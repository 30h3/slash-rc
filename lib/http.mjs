// Small HTTP helpers shared by the local socket and the home-network server.
export function respond(res, status, body, headers = {}) {
  if (res.writableEnded || res.destroyed) return;
  const data = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  if (!res.headersSent) res.writeHead(status, { "content-type": typeof body === "object" && !Buffer.isBuffer(body) ? "application/json" : "text/plain; charset=utf-8", "cache-control": "no-store", ...headers });
  res.end(data);
}

export function readText(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error("too large"), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

export async function readBody(req, limit = 4 * 1024 * 1024) {
  const text = await readText(req, limit);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error("bad JSON"), { status: 400 });
  }
}

// An error for the log: what kind and where, never its message, which can quote the data being handled.
export function describe(e) {
  const where = String(e?.stack || "").split("\n").slice(1, 4).map((l) => l.trim().replace(/\(?(?:file:\/\/)?[^\s(]*\/([^/]+:\d+:\d+)\)?/, "$1")).join(" < ");
  return `${e?.name || "Error"}${e?.code ? ` ${e.code}` : ""} ${where}`;
}
