// Serves a built folder on this computer only, with the headers and types of tools/static.mjs, on the first free port of
// a small fixed range. For the tests and the social image.
import { createStatic } from "../../tools/static.mjs";

const PORTS = [19610, 19649];

export async function serve(dir) {
  for (let port = PORTS[0]; port <= PORTS[1]; port++) {
    const server = createStatic(dir);
    const ok = await new Promise((done, failed) => {
      server.once("error", (e) => (e.code === "EADDRINUSE" ? done(false) : failed(e)));
      server.listen(port, "127.0.0.1", () => done(true));
    });
    if (ok) return { url: `http://127.0.0.1:${port}`, close: () => new Promise((done) => { server.close(done); server.closeAllConnections(); }) };
  }
  throw new Error(`no free port from ${PORTS[0]} to ${PORTS[1]}`);
}
