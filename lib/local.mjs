// The hooks' and the CLI's line to the daemon: HTTP over a Unix socket in the
// user's 0700 state folder, so only this user can reach it.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { P, ensureHome } from "./paths.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

export function call(method, route, body, { timeoutMs = 5000 } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request(
      { socketPath: P.sock, method, path: route, headers: data ? { "content-type": "application/json", "content-length": data.length } : {} },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try { json = text ? JSON.parse(text) : {}; } catch { /* not JSON */ }
          if (res.statusCode >= 400) reject(Object.assign(new Error(json?.error || `daemon said ${res.statusCode}`), { status: res.statusCode }));
          else resolve(json ?? {});
        });
      },
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error("daemon timed out")));
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

export async function alive() {
  try {
    await call("GET", "/local/ping", undefined, { timeoutMs: 1500 });
    return true;
  } catch {
    return false;
  }
}

// Starts the daemon in the background if it isn't running. It is not a child of the session, so it outlives it.
export async function ensureDaemon() {
  if (await alive()) return true;
  ensureHome();
  const out = fs.openSync(P.log, "a", 0o600);
  // A minimal environment: the daemon needs none of the session's variables (API keys, the inbox token).
  const keep = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TMPDIR", "SLASH_RC_HOME", "SLASH_RC_OPENSSL"];
  const env = Object.fromEntries(keep.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
  const child = spawn(process.execPath, [path.join(HERE, "daemon.mjs")], { detached: true, stdio: ["ignore", out, out], env: { ...env, SLASH_RC_DAEMON: "1" } });
  child.unref();
  fs.closeSync(out);
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setTimeout(r, 100));
    if (await alive()) return true;
  }
  throw new Error(`the slash-rc daemon didn't start; see ${P.log}`);
}
