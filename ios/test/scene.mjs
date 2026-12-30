// What the tests of signing in and of getting in share: the app on a simulated iPhone, a computer, the relay, and the account service, with a page of ours in place of
// GitHub's. The app is built with that service's address, and the simulated iPhone takes its certificate.
import "../../test/support/home.mjs";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { Rig } from "../../relay/test/support.mjs";
import { Daemon, sleep, tempDir } from "../../test/support/daemon.mjs";
import { say, turn, user } from "../../test/support/transcripts.mjs";
import { Accounts, WANTS_PASS, computer } from "./accounts.mjs";
import { APP, Hand } from "./hand.mjs";
import { wire } from "./wire.mjs";

export const device = process.env.SLASH_RC_SIMULATOR, pictures = process.env.PICTURES, PORT = 20031, PAGES = 20032, LETTERS = (process.env.LETTERS || "large").split(",");
export const skip = device ? false : "signing in needs a simulated iPhone of its own: SLASH_RC_SIMULATOR=<its id>";

// A certificate of our own, which only the simulated iPhone and the computer in this test take.
function certificate() {
  const dir = tempDir(), at = (f) => path.join(dir, f);
  fs.writeFileSync(at("cert.conf"), "[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=slash-rc test\n[ext]\nsubjectAltName=IP:127.0.0.1\nbasicConstraints=critical,CA:TRUE\nextendedKeyUsage=serverAuth\n");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "30", "-config", at("cert.conf"), "-keyout", at("key.pem"), "-out", at("cert.pem")], { stdio: "ignore" });
  return { file: at("cert.pem"), key: fs.readFileSync(at("key.pem")), cert: fs.readFileSync(at("cert.pem")) };
}

// The app, a computer that is in no account, the relay and the account service, and what the steps are made of.
export async function scene(t, settings = [], config = {}) {
  const h = await Hand.start(device, { settings: [`ACCOUNT_SERVICE=https://127.0.0.1:${PORT}`, `CLOUD_APP=http://127.0.0.1:${PAGES}`, ...settings] });
  t.after(() => h.close());
  const tls = certificate(), a = await Accounts.start(t, { port: PORT, tls });
  let relay = "";
  const page = http.createServer((q, r) => r.end(JSON.stringify({ relay })));
  await new Promise((r) => { page.listen(PAGES, "127.0.0.1", r); });
  const origin = `http://127.0.0.1:${PAGES}`, rig = await Rig.start({ origin, ...WANTS_PASS });
  relay = rig.url;
  const cloud = { relay, app: `${origin}/`, account: a.url }, { env } = computer("studio"), d = await Daemon.start({ ...config, env: { ...env, NODE_EXTRA_CA_CERTS: tls.file }, cloud }), w = await wire(d.port);
  t.after(async () => { w.close(); await d.stop(); await rig.stop(); page.closeAllConnections(); page.close(); });
  const s = await d.session("atlas", { title: "Fix the retries", lines: [user(1, "Hello"), say(2, "m2", "Hi there."), turn(3)] }), courier = s.courier();
  t.after(() => { courier.running = false; });

  const step = (name, run) => t.test(name, { skip: !!process.env.STEP && !/^(one|first)/.test(name) && !new RegExp(process.env.STEP).test(name) }, async () => {
    try { await run(); } catch (e) {
      if (pictures) {
        const file = path.join(pictures, `failed: ${name.slice(0, 40)}`);
        h.shot(`${file}.png`);
        let all = "";
        for (const id of [APP, "com.apple.springboard", "com.apple.SafariViewService"]) {
          await h.do("app", { id });
          all += `\n== ${id}\n${(await h.screen().catch(() => [])).filter((x) => x.name).map((x) => `${x.kind} ${JSON.stringify(x.name)} at ${x.at.map(Math.round)}${x.on ? "" : " (off)"}`).join("\n")}`;
        }
        fs.writeFileSync(`${file}.txt`, `${e.message}\n${a.heard.join("\n")}\n${all}\n`);
      }
      await h.do("app");
      throw e;
    }
  });
  // Settings scroll. What a step is about comes into the middle of the screen, whatever the size of the letters.
  const to = async (name, kind = "button") => {
    await h.sees(name, 10e3, kind);
    for (let i = 0, was; i < 40; i++) {
      const [screen, ...all] = await h.screen(), tall = screen.at[3], [, y, , height] = all.find((x) => x.kind === kind && x.name === name).at, middle = y + height / 2;
      const isEnd = middle === was && middle > tall * 0.15 && middle < tall * 0.95; // it moves no further
      was = middle;
      if (isEnd || (middle > tall * 0.2 && middle < tall * 0.86)) return { x: screen.at[2] / 2, y: middle };
      await h.do("swipe", middle < tall * 0.2 ? { from: [0.5, 0.45], to: [0.5, 0.7], slow: true } : { from: [0.5, 0.75], to: [0.5, 0.45], slow: true });
      await sleep(500);
    }
    throw new Error(`${name} doesn't come into view`);
  };
  const press = async (name) => { const { x, y } = await to(name); await h.do("point", { at: [x, y] }); };
  const shots = async (name, about, kind) => {
    if (!pictures) return;
    for (const letters of LETTERS) for (const mode of ["light", "dark"]) {
      h.set("content_size", letters);
      h.set("appearance", mode);
      await sleep(1500);
      if (about) await to(about, kind);
      await sleep(700);
      h.shot(path.join(pictures, `${name}${letters === "large" ? "" : "-largest"}-${mode}.png`));
    }
    h.set("content_size", "large");
    h.set("appearance", "light");
    await sleep(1500);
  };
  // iOS's question is the home screen's, and its window another process's. Both lie over the app.
  const within = async (id, run) => { await h.do("app", { id }); try { return await run(); } finally { await h.do("app"); } };
  // While iOS's question is still coming up, a tap on it can go nowhere.
  const question = (button) => within("com.apple.springboard", async () => {
    await h.sees(button, 15e3, "button");
    await sleep(700);
    await h.tap(button);
    await sleep(1200);
    if ((await h.screen()).some((e) => e.kind === "button" && e.name === button)) await h.tap(button);
  });
  // The window is open, with the page that stands in for GitHub's.
  const inWindow = (run) => within("com.apple.SafariViewService", async () => { await h.sees("This page stands in for GitHub", 30e3); await sleep(700); return run(); });
  const answers = async (words) => { await question("Continue"); await inWindow(() => h.tap(words, { kind: "any" })); };
  const closes = () => inWindow(async () => h.tap((await h.screen()).find((e) => e.kind === "button" && /^(Close|Cancel|Done)$/.test(e.name)).name));
  const pastes = async (from, port, title) => {
    await h.sees("All your computers on this phone", 30e3);
    h.copy((await from.call("POST", "/local/pair", {})).pairUrl.replace(/^http:\/\/[^/]+/, `http://127.0.0.1:${port}`));
    if (!(await h.screen()).some((e) => e.name === "Paste")) await press("Other ways");
    await to("Paste");
    await sleep(900);
    await h.tap("Paste");
    await h.sees(title, 30e3);
  };

  h.simctl("keychain", "reset"); // the simulated iPhone's own
  h.simctl("keychain", "add-root-cert", tls.file);
  h.set("content_size", "large");
  h.set("appearance", "light");
  await h.do("launch");
  return { h, a, d, s, rig, origin, tls, cloud, step, to, press, shots, within, question, inWindow, answers, closes, pastes, pairs: () => pastes(d, w.port, /^Fix the retries/) };
}
