// OpenClaw's adapter.
import { ROOT, tempDir } from "./support/daemon.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { writeLauncher } from "../lib/paths.mjs";

const KEY = "agent:main:main", TOKEN = "not-a-real-token", dir = tempDir();
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

// ---------------------------------------------------------------- the command itself: OpenClaw's plugin

const PLUGIN = path.join(ROOT, "adapters", "openclaw", "plugin");
const script = (file, text) => fs.writeFileSync(file, `#!/bin/sh\n${text}\n`, { mode: 0o755 });

// OpenClaw as far as the plugin can tell: the modules that it gets from there, and what it registers. `openclaw` is what those say.
const openclaw = globalThis.openclaw = { scope: undefined, auth: { mode: "token", token: TOKEN }, running: undefined };
let registered;
async function load() {
  const root = path.join(dir, "openclaw"), sdk = path.join(root, "node_modules", "openclaw");
  fs.mkdirSync(path.join(sdk, "plugin-sdk"), { recursive: true });
  fs.cpSync(PLUGIN, path.join(root, "plugin"), { recursive: true });
  fs.writeFileSync(path.join(sdk, "package.json"), JSON.stringify({ name: "openclaw", type: "module", exports: { "./plugin-sdk/*": "./plugin-sdk/*.js" } }));
  const parts = { "plugin-runtime": "getPluginRuntimeGatewayRequestScope = () => openclaw.scope", "gateway-runtime": "resolveGatewayAuth = () => openclaw.auth", "agent-harness-runtime": "resolveActiveEmbeddedRunSessionId = () => openclaw.running" };
  for (const [name, code] of Object.entries(parts)) fs.writeFileSync(path.join(sdk, "plugin-sdk", `${name}.js`), `export const ${code};\n`);
  const { default: plugin } = await import(pathToFileURL(path.join(root, "plugin", "index.js")));
  const commands = [], runtime = { config: { current: () => ({ gateway: {} }) }, agent: { resolveAgentWorkspaceDir: () => "/work/atlas" } };
  plugin.register({ rootDir: path.join(root, "plugin"), config: {}, runtime, registerCommand: (c) => commands.push(c) });
  assert.equal(commands.length, 1, "it has a command, and nothing else that OpenClaw would run");
  return commands[0];
}
// What typing it answers. `ctx` is what OpenClaw says about it.
const type = async (args, ctx = {}) => (await (registered ||= load())).handler({ channel: "webchat", sessionKey: KEY, agentId: "main", args, ...ctx });

// A connection as OpenClaw's terminal has it, to somebody at this computer.
const client = (more = {}) => ({ connect: { client: { id: "openclaw-tui" } }, internal: { isLocalClient: true }, webSocket: { _socket: { localAddress: "127.0.0.1", localPort: 1, remotePort: 2 } }, ...more });

test("/slash-rc from a chat app is refused, and so is everything else that wasn't typed at this computer", async () => {
  const log = path.join(dir, "started"), sessionId = "s1", telegram = { channel: "telegram", senderId: "4242", senderIsOwner: true, isAuthorizedSender: true, sessionId };
  script(path.join(process.env.SLASH_RC_HOME, "slash-rc"), `echo started >> '${log}'`);
  const refused = async (scope, ctx, why) => {
    openclaw.scope = scope;
    for (const args of ["", "cloud", "slack", "pair", "confirm 123456", "off"]) {
      const said = await type(args, { sessionId, ...ctx });
      assert.deepEqual(Object.keys(said), ["text"]);
      assert.match(said.text, why);
    }
  };
  const elsewhere = /^\/slash-rc only works at the computer that OpenClaw runs on\./;
  await refused(undefined, telegram, elsewhere);
  await refused({ client: client() }, telegram, elsewhere); // whoever else is there at that moment
  for (const channel of ["telegram", "slack", "whatsapp", "discord", "", undefined]) await refused({ client: client() }, { channel }, elsewhere); // and if nothing else gives it away
  await refused(undefined, {}, elsewhere); // openclaw agent --message, say
  await refused({ client: client() }, { senderId: "4242" }, elsewhere);
  await refused({ client: client({ internal: { isLocalClient: false } }) }, {}, elsewhere);
  await refused({ client: client({ internal: undefined }) }, {}, elsewhere);
  for (const id of ["openclaw-ios", "openclaw-macos", "openclaw-android", "webchat", "gateway-client", "cli", undefined]) await refused({ client: client({ connect: { client: { id } } }) }, {}, elsewhere);
  // What it can't do yet, or can't know.
  await refused({ client: client({ webSocket: { _socket: { localPort: 1, remotePort: 2, encrypted: true } } }) }, {}, /only TLS connections/);
  await refused({ client: client({ webSocket: undefined }) }, {}, /works differently from what slash-rc expects, so nothing was shared/);
  await refused({ client: client() }, { sessionId: undefined }, /Send one, then type \/slash-rc/);
  openclaw.auth = { mode: "trusted-proxy" };
  await refused({ client: client() }, {}, /gateway\.auth\.mode is trusted-proxy/);
  openclaw.auth = { mode: "token", token: TOKEN };
  assert.equal(fs.existsSync(log), false, "nothing was even started");
});

test("an OpenClaw that slash-rc doesn't know shares nothing, and neither does a slash-rc that is gone", async () => {
  openclaw.scope = { client: client() };
  const start = path.join(process.env.SLASH_RC_HOME, "slash-rc");
  const gives = async (why) => assert.match((await type("", { sessionId: "s1" })).text, why);
  for (const [text, why] of [["exit 1", /slash-rc gave no answer/], ["echo 'Node 16 is too old' >&2; exit 1", /Node 16 is too old/], ["echo hello", /makes no sense\. Update it/]]) {
    script(start, text);
    await gives(why);
  }
  // The gateway fetches a plugin from Git again whenever it starts, and for a moment its files are gone. No stack trace for that.
  const updating = /^slash-rc isn't where it was\. If OpenClaw's gateway has only just started, it is still updating its plugins: type it again in a moment\. Otherwise install slash-rc again\.$/;
  script(start, `exec '${process.execPath}' '${path.join(dir, "gone.mjs")}' "$@"`);
  await gives(updating);
  writeLauncher();
  fs.writeFileSync(start, fs.readFileSync(start, "utf8").replaceAll(path.dirname(ROOT), path.join(dir, "gone")));
  await gives(updating);
  fs.chmodSync(start, 0o600);
  await gives(/^slash-rc doesn't start \(.*EACCES\)\. Install it again\.$/);
  fs.rmSync(start);
  await gives(updating);
  openclaw.running = null;
});
