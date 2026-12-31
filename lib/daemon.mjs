// The bridge: one per user, started on demand by /slash-rc.
//
// It puts the parts together: the rules and sessions (core.mjs), the hooks' private socket (localapi.mjs) and the
// transports that carry a phone's requests, over the home network (lan.mjs) and, only when it is asked for, through
// slash-rc Cloud (cloud/) or a chat app (chat/).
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
import { alive, launch, writeDown } from "./local.mjs";
import { createLocalServer } from "./localapi.mjs";
import { preferredHost } from "./net.mjs";
import { PairPage } from "./pairpage.mjs";
import { P, ensureHome, leads, loadConfig, newest, whole, writeLauncher } from "./paths.mjs";
import { Push } from "./push.mjs";
import { where, why } from "./where.mjs";

const VERSION = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8")).version;
const log = (...a) => console.log(new Date().toISOString(), ...a);

ensureHome();
const config = loadConfig();
const computer = os.hostname().split(".")[0].slice(0, 60);
const page = new PairPage("pair.html"), cloudPage = new PairPage("pair-cloud.html");
const home = new Devices();
const cloud = new Cloud({ config, version: VERSION, computer, page: cloudPage, home: (id) => !!home.get(id), log });
const chats = new Chats({ config, computer, log });
const devices = { lan: home, ...cloud.devices, ...chats.devices };
const push = new Push({ config, log });
const pairing = new Pairing(config.pairCodeMinutes);
let onPage = ""; // which code the page at home has
const core = new Core({ config, version: VERSION, computer, log, devices, push, letIn: P.letIn });

// A new pairing code for the home network. None where it would lead nowhere: whoever asks says what works instead.
function pairLan({ workspace } = {}) {
  const at = where({ pairFrom: config.pairFrom, workspace });
  if (at.reach === "none") throw Object.assign(new Error(why(at.what)), { status: 409 });
  const { pid, key, expires } = pairing.create();
  onPage = pid;
  const appUrl = `http://${preferredHost(config.pairFrom).address}:${config.port}/`; // 127.0.0.1 only if `pairFrom` has it: see where()
  const pairUrl = `${appUrl}#p=${pid}.${key}`;
  const shown = page.write({
    url: pairUrl, expires, title: "Pair your phone · slash-rc",
    how: "Use its camera, on the same Wi-Fi as this computer. On an iPhone, add slash-rc to your Home Screen when it asks, then open it from there.",
    after: "It holds the key that encrypts everything between this computer and your phone, so don’t share it.",
  });
  log("pairing code issued");
  return { ...shown, appUrl, pairUrl, expires, open: () => !!pairing.key(pid) };
}

let ready;
const lan = createLanServer({ core, config, devices: devices.lan, pairing, version: VERSION, log, onPaired: (phone) => { core.entered("phone", phone); core.relist(); if (!pairing.key(onPage)) page.remove(); }, ready: new Promise((r) => { ready = r; }) });
const local = createLocalServer({ core, config, version: VERSION, devices, pairLan, cloud, chats, onShutdown: shutdown });

// A code is over when this ends, so its page is, too. It is still there after a crash, or if somebody killed the one before.
const closePages = () => { for (const p of [page, cloudPage]) p.remove(); };

function shutdown() {
  core.saveAll();
  chats.stop();
  for (const c of core.conns.values()) c.close();
  cloud.stop();
  closePages();
  fs.rmSync(P.sock, { force: true });
  fs.rmSync(P.pid, { force: true });
  process.exit(0);
}
process.on("unhandledRejection", (e) => log("error:", describe(e)));

// Whoever takes slash-rc out of a tool expects that to be all. If this ran from that tool's copy, another copy takes over, for the
// other tools and for the phones. If there is none, this ends by itself, once nothing is shared any more. Neither happens at once: an
// update can take the files away for a moment.
let without = 0;
function stay() {
  const next = newest();
  if (next && !leads()) writeLauncher(); // this copy or another tool's is the one that has gone
  without = (next ? whole() : core.live.length) ? 0 : without + 1;
  if (without < (next ? 2 : 10)) return;
  log(next ? "the files that this ran from are gone, so another copy takes over" : "slash-rc isn't installed any more");
  if (next) launch(next);
  shutdown();
}

// There is one at a time. Whoever gets the port is it, and only then touches what is there for one: the socket, the sessions'
// files, the pages with a code, the bot and the relay. A second one leaves everything as it is.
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

closePages();
writeLauncher();
push.keepOnly(Object.values(devices).flatMap((d) => (d.phones?.() || d.all).map((x) => x.id)));
await core.restore();
cloud.use(core);
await chats.use(core);
setInterval(() => {
  core.sweep();
  try { stay(); } catch (e) { log("error:", describe(e)); } // no room on the disk, say, or no Node any more: as it is, it works
}, 30e3).unref();

fs.rmSync(P.sock, { force: true });
local.on("error", (e) => { log(`can't open the local socket ${P.sock}: ${e.code || "error"}`); process.exit(1); });
local.listen(P.sock, () => fs.chmodSync(P.sock, 0o600));
await writeDown();
ready();
log(`slash-rc ${VERSION} listening: http ${config.bind}:${config.port}, local ${P.sock}`);
