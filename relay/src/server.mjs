// The relay as a process: settings from the environment, two ports, and a clean end.
import { readConfig } from "./config.mjs";
import { Relay } from "./relay.mjs";

// One line per event, about the relay itself. Never an address, a room, a key or anything a client sent.
const log = (event, more = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), event, ...more }));
// What kind of error and where, never its message, which can quote what was being handled.
const describe = (e) => ({ error: e?.code || e?.name || "Error", where: String(e?.stack || "").split("\n").slice(1, 4).map((l) => /([^/\s(]+:\d+):\d+\)?$/.exec(l)?.[1]).filter(Boolean) });

let relay;
try {
  relay = new Relay(readConfig(), { log });
  log("listening", await relay.listen());
} catch (e) {
  console.error(`The relay can't start: ${e.message}`);
  process.exit(1);
}

let stopping = false;
async function stop(why) {
  if (stopping) return;
  stopping = true;
  log("stopping", { why, connections: relay.conns.size });
  await relay.stop();
  log("stopped");
  process.exit(0);
}
process.on("SIGTERM", () => stop("SIGTERM"));
process.on("SIGINT", () => stop("SIGINT"));
process.on("unhandledRejection", (e) => log("error", describe(e)));
process.on("uncaughtException", (e) => {
  log("stopped by an error", describe(e));
  process.exit(1);
});
