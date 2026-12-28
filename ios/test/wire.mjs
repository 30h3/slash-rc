// Stands between the phone and whatever it talks to, for what a test wants lost or late on the way.
//   lose = "answer"    the next request arrives, and nothing after it: `lost` counts them
//   lose = "request"   nor does the request
//   lose = "time"      its answer waits until speak(), or never comes after swallow(). Only at home
//   hush()             so does what the computer says by itself, on the connections that there are. Only at home
//   hold()             keeps back what the phone sends next, `held` counts it, until release()
//   cut()              nobody can be reached any more, until mend()
//   leave()            the same, but what has been asked goes on waiting, as on a phone that leaves the network. Only at home
//   to                 the port of whoever is there. After cut(), another one can take the address
//   sent               bytes that the phone has sent, all in all
// At home that is about the requests that `which` names: their paths can be read. Through a relay nobody can tell them apart, so it
// is the connection that is lost, or late, with everything on it; one that is made after that is let through. hold([3, Infinity]) is about all
// connections after the third, the computer's own counted.
import net from "node:net";

export async function wire(port) {
  const w = { to: port, which: /\/send$/, lose: null, lost: 0, held: 0, sent: 0, seen: [] };
  const open = new Set();
  let gate = null, made = 0, held = []; // connections there have been, and which of them are held: after this one, and up to that one
  let unsaid = null;
  w.hold = (those = [0, made]) => { gate = Promise.withResolvers(); w.held = 0; held = those; };
  w.release = () => { gate?.resolve(); gate = null; };
  w.hush = () => { unsaid ??= []; for (const c of open) if (c.isStream) c.waits = unsaid; };
  w.speak = () => { for (const say of unsaid ?? []) say(); unsaid = null; };
  w.swallow = () => { for (const c of open) if (unsaid && c.waits === unsaid) c.phone.destroy(); unsaid = null; };

  const server = net.createServer((phone) => {
    const up = net.connect(w.to, "127.0.0.1"), n = ++made, c = { phone, isStream: false, waits: null };
    let first = true, relayed = false, deaf = false, gone = false, before = Promise.resolve();
    phone.on("data", (b) => {
      w.sent += b.length;
      const head = b.toString("latin1").slice(0, 2000), path = /^(?:POST|GET) (\S+) /.exec(head)?.[1];
      if (first && /^GET \/v1 /.test(head)) relayed = /^origin:/im.test(head); // the computer's own connections say no origin
      const about = first && relayed ? false : relayed ? b.length > 60 : path && w.which.test(path);
      first = false;
      if (path) w.seen.push(path);
      c.isStream ||= path === "/api/stream";
      if (about && gate && (!relayed || (n > held[0] && n <= held[1]))) {
        w.held++;
        const { promise } = gate;
        before = before.then(() => promise);
      } else if (about && w.lose) {
        const { lose } = w;
        w.lose = null;
        w.lost++;
        if (lose === "time") c.waits = unsaid ??= [];
        else {
          deaf = true;
          if (lose === "request") return phone.destroy(), up.destroy();
          setTimeout(() => { phone.destroy(); up.destroy(); }, 100);
        }
      }
      before = before.then(() => { up.write(b); });
    });
    up.on("data", (b) => { if (!deaf && !gone) unsaid && c.waits === unsaid ? unsaid.push(() => phone.write(b)) : phone.write(b); });
    up.on("close", () => phone.destroy());
    // What is held can still arrive after the phone has given up on it.
    phone.on("close", () => { gone = true; before.then(() => setTimeout(() => up.destroy(), 100)); });
    for (const x of [phone, up]) x.on("error", () => {});
    open.add(c);
    phone.on("close", () => open.delete(c));
  });
  w.cut = () => { server.close(); for (const c of open) c.phone.destroy(); };
  w.leave = () => { server.close(); for (const c of open) if (c.isStream) c.phone.destroy(); };
  w.mend = () => new Promise((r) => { server.listen(w.port, "127.0.0.1", r); });
  await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  w.port = server.address().port;
  w.close = () => server.close();
  server.unref();
  return w;
}
