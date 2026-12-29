// /slash-rc in OpenClaw. The gateway loads this as a plugin, and makes a copy of this folder for that, so nothing outside it can be
// imported here.
//
// Until the command is typed, it only writes down where this copy is. Then it says where that was, and hands what was typed to a process of its own
// (../main.mjs), which makes sure that a person did it, and follows the session for as long as it is shared. The answer goes to where
// the command was typed. The model gets none of it.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// What a person at the computer types in: OpenClaw's terminal and its dashboard. Whatever else reaches a session comes from outside:
// chat apps, phones, other programs.
const HERE = new Set(["openclaw-tui", "openclaw-control-ui"]);
const ELSEWHERE = "/slash-rc only works at the computer that OpenClaw runs on. Type it in OpenClaw's terminal (openclaw tui) or in its dashboard there.";
const OTHER = "This version of OpenClaw works differently from what slash-rc expects, so nothing was shared. Update both.";
// While OpenClaw's gateway starts, it fetches plugins that came from Git again, and for a moment their files are gone.
const MISSING = "slash-rc isn't where it was. If OpenClaw's gateway has only just started, it is still updating its plugins: type it again in a moment. Otherwise install slash-rc again.";

const HOME = process.env.SLASH_RC_HOME || path.join(os.homedir(), ".slash-rc");
const real = (p) => { try { return fs.realpathSync(p); } catch { return ""; } };
const sdk = (part) => import(`openclaw/plugin-sdk/${part}`).catch(() => { throw new Error(OTHER); });

const rootOf = (folder) => [folder, path.join(folder, "..", "..", "..")].map(real).find((r) => r && fs.existsSync(path.join(r, "bin", "slash-rc.mjs")));

// OpenClaw puts an update into a folder of its own and deletes the one before, which slash-rc's background process may be running from. That
// goes on from another copy by itself if it knows of one, so this one goes on its list (lib/paths.mjs). Without a list it has never run here.
function writeCopy(folder) {
  const list = path.join(HOME, "copies"), next = `${list}.${process.pid}`;
  try {
    const root = rootOf(folder), known = fs.readFileSync(list, "utf8").split("\n").filter(Boolean);
    if (!root || known.includes(root)) return;
    fs.writeFileSync(next, [...known, root, ""].join("\n"), { mode: 0o600 });
    fs.renameSync(next, list);
  } catch { /* /slash-rc does it as well */ }
}

// slash-rc's own command follows its updates. If OpenClaw installed all of slash-rc by itself, that is another copy, and the rest is there.
function command(folder) {
  const root = rootOf(folder);
  if (!root || root === real(path.join(HOME, "current"))) return [path.join(HOME, "slash-rc")];
  return [process.execPath, path.join(root, "bin", "slash-rc.mjs")];
}

// Whether a turn is running in this session.
async function working(key) {
  const { resolveActiveEmbeddedRunSessionId: running } = await sdk("agent-harness-runtime");
  if (!running) throw new Error(OTHER);
  return !!running(key);
}

// Where the command was typed, and how to reach the gateway from there. Throws if that wasn't at this computer.
async function place(api, ctx) {
  if (ctx.channel !== "webchat") throw new Error(ELSEWHERE);
  const { client } = (await sdk("plugin-runtime")).getPluginRuntimeGatewayRequestScope?.() || {};
  if (!HERE.has(client?.connect?.client?.id) || client.internal?.isLocalClient !== true || ctx.senderId) throw new Error(ELSEWHERE);
  const { localAddress, localPort, remotePort, encrypted } = client.webSocket?._socket || {};
  if (!localPort || !remotePort) throw new Error(OTHER);
  if (encrypted) throw new Error("This gateway takes only TLS connections (gateway.tls), and slash-rc can't make those yet.");
  if (!ctx.sessionId) throw new Error("A session begins with your first message. Send one, then type /slash-rc.");

  const { resolveGatewayAuth } = await sdk("gateway-runtime");
  const config = api.runtime.config?.current?.() ?? api.config;
  const { mode, token, password } = resolveGatewayAuth({ authConfig: config.gateway?.auth, env: process.env });
  if (!(mode === "none" || (mode === "token" && token) || (mode === "password" && password))) throw new Error(`slash-rc gets into OpenClaw's gateway with its token or password, and can't here (gateway.auth.mode is ${mode}).`);
  return {
    client: client.connect.client.id, key: ctx.sessionKey, sid: ctx.sessionId, agent: ctx.agentId, folder: api.runtime.agent.resolveAgentWorkspaceDir(config, ctx.agentId),
    host: localAddress.includes(":") && !localAddress.startsWith("::ffff:") ? "[::1]" : "127.0.0.1", port: localPort, from: remotePort, auth: { [mode]: token || password },
  };
}

// What the command answers: { lines, link, expires }. What it is told has the gateway's token in it, so that goes to its standard input
// and not into its arguments, which everybody on the computer can see.
function ask([program, ...args], words) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, [...args, "adapter", "openclaw"], { cwd: os.homedir(), detached: true, stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    const timer = setTimeout(() => { reject(new Error("slash-rc gave no answer.")); child.kill(); }, 60e3);
    child.stdin.on("error", () => {});
    child.on("error", (e) => reject(new Error(e.code === "ENOENT" ? MISSING : `slash-rc doesn't start (${e.message}). Install it again.`)));
    child.on("close", () => { clearTimeout(timer); reject(new Error(/^Error: Cannot find module|no longer where it was installed/m.test(err) ? MISSING : err.trim() || "slash-rc gave no answer.")); });
    child.stderr.on("data", (c) => { err = (err + c).slice(-2000); });
    child.stdout.on("data", (c) => {
      out += c;
      if (!out.includes("\n")) return;
      clearTimeout(timer);
      try { resolve(JSON.parse(out)); } catch { reject(new Error("slash-rc gave an answer that makes no sense. Update it.")); }
      for (const s of child.stdio) s.destroy(); // it stays as long as the session is shared, and the gateway needn't wait for it
      child.unref();
    });
    child.stdin.end(`${JSON.stringify(words)}\n`);
  });
}

// OpenClaw takes the answer for Markdown.
export const plain = (line) => line.replace(/[\\`*<>[\]]/g, "\\$&").replaceAll("\n", "  \n");

// OpenClaw keeps a command and its answer in the conversation, and a turn that is running then breaks off ("Transcript changed while
// preparing rewrite", after its own /whoami too). A side result is only shown, so that is how the answer comes then.
function answer(typed, { lines, link, expires }, busy) {
  const text = lines.map(plain).join("\n\n");
  if (busy) return { text, btw: { question: `/slash-rc ${typed}`.trim() } };
  // OpenClaw draws a code itself, for its own pairing, and does the same with this one.
  return link ? { text, channelData: { openclawPairingQr: { setupCode: link, expiresAtMs: expires } }, sensitiveMedia: true } : { text };
}

export default {
  id: "slash-rc",
  name: "slash-rc",
  description: "Follow and steer a session from your phone: type /slash-rc",
  register(api) {
    writeCopy(api.rootDir);
    api.registerCommand({
      name: "slash-rc",
      description: "Follow and steer this session from your phone",
      acceptsArgs: true,
      activeRunSafe: true, // it can be typed while the model works
      requiredScopes: ["operator.admin"],
      handler: async (ctx) => {
        const text = ctx.args || "";
        let said;
        try {
          said = await ask(command(api.rootDir), { ...(await place(api, ctx)), busy: await working(ctx.sessionKey), text });
        } catch (e) {
          said = { lines: [e.message] };
        }
        return answer(text, said, await working(ctx.sessionKey).catch(() => false));
      },
    });
  },
};
