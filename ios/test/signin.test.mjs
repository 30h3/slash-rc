// Signing in on a simulated iPhone: the tap in Settings, iOS's question, its window with the service's pages, and the way back into the app. The
// service is the real one (accounts/src), on this Mac, and a page of ours stands in for GitHub's, so nothing leaves it. The app is built with
// that service's address, and the simulated iPhone takes its certificate. It needs what screens.test.mjs needs, and forgets the same:
//   SLASH_RC_SIMULATOR=<its id, from: xcrun simctl list> node --test ios/test/signin.test.mjs
// PICTURES=<folder>: each state, by day and by night. LETTERS=large,accessibility-extra-extra-extra-large: in these sizes. STEP=<regular expression>:
// only the steps whose names match, after the first.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { Rig } from "../../relay/test/support.mjs";
import { Daemon, sleep, tempDir, until } from "../../test/support/daemon.mjs";
import { say, turn, user } from "../../test/support/transcripts.mjs";
import { Accounts, BACK, WANTS_PASS, computer } from "./accounts.mjs";
import { APP, Hand } from "./hand.mjs";
import { wire } from "./wire.mjs";

const device = process.env.SLASH_RC_SIMULATOR, pictures = process.env.PICTURES, PORT = 20031, LETTERS = (process.env.LETTERS || "large").split(",");
const skip = device ? false : "signing in needs a simulated iPhone of its own: SLASH_RC_SIMULATOR=<its id>";
const ONLY = "This iPhone reaches studio only on your home network. Away from home it takes slash-rc Cloud or your own VPN.", ON = "On. This iPhone reaches studio from anywhere, as long as it's awake and online.";

// A certificate of our own, which only the simulated iPhone and the computer in this test take.
function certificate() {
  const dir = tempDir(), at = (f) => path.join(dir, f);
  fs.writeFileSync(at("cert.conf"), "[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=slash-rc test\n[ext]\nsubjectAltName=IP:127.0.0.1\nbasicConstraints=critical,CA:TRUE\nextendedKeyUsage=serverAuth\n");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "30", "-config", at("cert.conf"), "-keyout", at("key.pem"), "-out", at("cert.pem")], { stdio: "ignore" });
  return { file: at("cert.pem"), key: fs.readFileSync(at("key.pem")), cert: fs.readFileSync(at("cert.pem")) };
}

// The app, a computer that is in no account, the relay and the account service, and what the steps are made of.
async function scene(t, settings = []) {
  const h = await Hand.start(device, { settings: [`ACCOUNT_SERVICE=https://127.0.0.1:${PORT}`, ...settings] });
  t.after(() => h.close());
  const tls = certificate(), a = await Accounts.start(t, { port: PORT, tls });
  let relay = "";
  const page = http.createServer((q, r) => r.end(JSON.stringify({ relay })));
  await new Promise((r) => { page.listen(0, "127.0.0.1", r); });
  const origin = `http://127.0.0.1:${page.address().port}`, rig = await Rig.start({ origin, ...WANTS_PASS });
  relay = rig.url;
  const cloud = { relay, app: `${origin}/`, account: a.url }, { env } = computer("studio"), d = await Daemon.start({ env: { ...env, NODE_EXTRA_CA_CERTS: tls.file }, cloud }), w = await wire(d.port);
  t.after(async () => { w.close(); await d.stop(); await rig.stop(); page.closeAllConnections(); page.close(); });
  const s = await d.session("atlas", { title: "Fix the retries", lines: [user(1, "Hello"), say(2, "m2", "Hi there."), turn(3)] }), courier = s.courier();
  t.after(() => { courier.running = false; });

  const step = (name, run) => t.test(name, { skip: !!process.env.STEP && !/^one tap/.test(name) && !new RegExp(process.env.STEP).test(name) }, async () => {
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
    for (let i = 0; i < 40; i++) {
      const [screen, ...all] = await h.screen(), tall = screen.at[3], [, y, , height] = all.find((x) => x.kind === kind && x.name === name).at, middle = y + height / 2;
      if (middle > tall * 0.2 && middle < tall * 0.86) return { x: screen.at[2] / 2, y: middle };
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
      await to(about, kind);
      await sleep(700);
      h.shot(path.join(pictures, `${name}${letters === "large" ? "" : "-largest"}-${mode}.png`));
    }
    h.set("content_size", "large");
    h.set("appearance", "light");
    await sleep(1500);
  };
  // iOS's question is the home screen's, and its window another process's. Both lie over the app.
  const within = async (id, run) => { await h.do("app", { id }); try { return await run(); } finally { await h.do("app"); } };
  const question = (button) => within("com.apple.springboard", () => h.tap(button, { wait: 15 }));
  // The window is open, with the page that stands in for GitHub's.
  const inWindow = (run) => within("com.apple.SafariViewService", async () => { await h.sees("This page stands in for GitHub", 30e3); await sleep(700); return run(); });
  const answers = async (words) => { await question("Continue"); await inWindow(() => h.tap(words, { kind: "any" })); };
  const closes = () => inWindow(async () => h.tap((await h.screen()).find((e) => e.kind === "button" && /^(Close|Cancel|Done)$/.test(e.name)).name));
  const pastes = async (from, port, title) => {
    await h.sees("This phone isn't paired", 30e3);
    h.copy((await from.call("POST", "/local/pair", {})).pairUrl.replace(/^http:\/\/[^/]+/, `http://127.0.0.1:${port}`));
    await sleep(900);
    await h.tap("Paste");
    await h.sees(title, 30e3);
  };

  h.simctl("keychain", "reset"); // the simulated iPhone's own
  h.simctl("keychain", "add-root-cert", tls.file);
  h.set("content_size", "large");
  h.set("appearance", "light");
  await h.do("launch");
  return { h, a, d, cloud, step, to, press, shots, within, question, inWindow, answers, closes, pastes, pairs: () => pastes(d, w.port, /^Fix the retries/) };
}

test("signing in on the iPhone", { skip }, async (t) => {
  const { h, a, d, cloud, step, to, press, shots, within, question, inWindow, answers, closes, pastes, pairs } = await scene(t);
  const leaves = () => d.call("POST", "/local/cloud/leave"), signins = () => a.rows("SELECT count(*) AS n FROM signins")[0].n;

  await step("one tap, iOS's question, yes at GitHub, and it is on: nothing was typed at the computer", async () => {
    await pairs();
    await h.tap("Use it away from home"); // the last line of the list. It leads to where that is in Settings
    await h.sees(ONLY, 5e3, "text");
    await h.sees("slash-rc Cloud needs an account: studio goes into yours. You sign in with GitHub, once for all your computers.", 5e3, "text");
    await shots("1-tap", "Use it away from home");
    assert.deepEqual(a.heard, [], "nobody was asked anything yet");
    await press("Use it away from home");
    await within("com.apple.springboard", async () => {
      await h.sees(/slash-rc.*Wants to Use.*127\.0\.0\.1.*to Sign In/);
      if (pictures) h.shot(path.join(pictures, "2-question.png"));
    });
    await question("Continue");
    await inWindow(async () => {
      if (pictures) h.shot(path.join(pictures, "3-window.png"));
      await h.tap("Tell them", { kind: "any" });
    });
    await h.sees(ON, 30e3, "text");
    assert.deepEqual([a.people(), (await d.call("GET", "/local/status")).devices.map((x) => [x.name, !!x.away])], [{ octocat: 1 }, [["iPhone app", true]]]);
    await shots("4-on", ON, "text");
    await to("Delete account");
    await h.sees("Signed in as octocat (GitHub).", 5e3, "text");
    await shots("5-signed-in", "Sign out");
  });

  await step("signed out, everything stays as it is, and the account is a button away", async () => {
    await press("Sign out");
    await h.sees("It's for using your computers away from home. At home, slash-rc works without one.", 15e3, "text");
    await until(() => signins() === 0, "the service to hear of it");
    await shots("6-signed-out", "Continue with GitHub");
    await to(ON, "text");
  });

  await step("a computer that has left its account: iOS's question, the window and GitHub each take a no, and then one tap puts it back", async () => {
    await leaves();
    const LEFT = "On, but studio isn't in a slash-rc account any more. Until it is, this iPhone reaches it only at home.", calmly = async () => {
      await h.sees(`You didn't sign in. ${LEFT}`, 15e3, "text");
      assert.ok(!(await h.screen()).some((e) => /couldn't|didn't work/i.test(e.name)));
    };
    await to(LEFT, "text");
    await shots("7-left", "Connect it again");
    await press("Connect it again");
    await question("Cancel");
    await calmly();
    await press("Connect it again");
    await question("Continue");
    await closes();
    await calmly();
    a.instead["GET /in/github/back"] = (_, res) => res.writeHead(303, { location: `${BACK}?error=declined` }).end(); // the service that calls the app back for that, too
    await press("Connect it again");
    await answers("Don't tell them");
    await calmly();
    a.instead = {};
    assert.deepEqual([a.people(), signins()], [{ octocat: 0 }, 0]);
    await press("Connect it again");
    await answers("Tell them");
    await h.sees(ON, 30e3, "text");
    assert.deepEqual([a.people(), signins()], [{ octocat: 1 }, 1]);
  });

  await step("the app is closed while the window is open: nobody is signed in, and the next tap does it all", async () => {
    await press("Turn off use away from home");
    await to("Use it away from home");
    await press("Sign out");
    await h.sees("Continue with GitHub", 15e3, "button");
    await leaves();
    await h.sees("slash-rc Cloud needs an account: studio goes into yours. You sign in with GitHub, once for all your computers.", 15e3, "text");
    await press("Use it away from home");
    await question("Continue");
    await inWindow(() => {});
    await h.do("launch");
    await h.sees(/^Fix the retries/, 30e3);
    await h.tap("Use it away from home");
    await h.sees(ONLY, 5e3, "text");
    assert.equal(signins(), 0);
    await press("Use it away from home");
    await answers("Tell them");
    await h.sees(ON, 30e3, "text");
  });

  await step("an account with as many computers as it takes: the computer says so, and its page is a button away", async () => {
    await press("Turn off use away from home");
    await to("Use it away from home");
    await leaves();
    for (let i = 0; i < 20; i++) a.rows("INSERT INTO computers (key, person, since, last) SELECT ?, id, 1, 1 FROM people", `key ${i}`);
    await h.sees("slash-rc Cloud needs an account: studio goes into yours, octocat (GitHub).", 15e3, "text");
    await shots("8-signed-in-tap", "Use it away from home");
    await press("Use it away from home");
    await h.sees(`Your slash-rc account has as many computers as it takes. Remove one there first: ${a.url}`, 20e3, "text");
    await shots("9-full", "Use it away from home");
    await h.sees("Open your account's page", 5e3, null);
    a.rows("DELETE FROM computers");
    await press("Use it away from home");
    await h.sees(ON, 30e3, "text");
  });

  await step("deleting the account asks first, and says what follows and where GitHub still lists us", async () => {
    await press("Delete account");
    await h.sees("Delete your account?");
    if (pictures) { await sleep(700); h.shot(path.join(pictures, "10-delete.png")); }
    await h.tap("Keep it");
    await sleep(700);
    assert.deepEqual(a.people(), { octocat: 1 });
    await press("Delete account");
    await h.tap("Delete it");
    await h.sees("Your account is deleted. Your computers stop using Cloud within three days at the latest.", 15e3, "text");
    assert.deepEqual([a.people(), signins()], [{}, 0]);
    await shots("11-deleted", "Continue with GitHub");
    await press("Continue with GitHub");
    await answers("Tell them");
    await h.sees("Signed in as octocat (GitHub).", 30e3, "text");
  });

  await step("whoever has unpaired their last computer finds the way out of their account on the first screen, and nothing else of it there", async () => {
    await press("Unpair this phone");
    await h.tap("Unpair");
    await h.sees("This phone isn't paired");
    await shots("12-first-screen", "Sign out");
    await press("Sign out");
    await h.gone("Sign out");
    assert.ok(!(await h.screen()).some((e) => /account|sign in|continue with/i.test(e.name)), "nothing about an account");
    assert.equal(signins(), 0);
  });

  await step("a computer that goes by another account service has its own words for it, and no button", async () => {
    const den = await Daemon.start({ ...computer("den"), cloud: { ...cloud, account: "https://account.example.org" } });
    t.after(() => den.stop());
    await den.session("site", { title: "Landing page" });
    await h.do("launch");
    await pastes(den, den.port, /^Landing page/);
    await h.tap("Settings");
    await h.sees("This iPhone reaches den only on your home network. Away from home it takes slash-rc Cloud or your own VPN. Your computer isn't in a slash-rc account yet. Type /slash-rc cloud there to sign in.", 15e3, "text");
    assert.ok(!(await h.screen()).some((e) => e.name === "Use it away from home"));
    await shots("13-other-service", "Away from home", "text");
  });
});

// Its sheet wants a team at Apple and an account there, so nobody taps it here.
test("an app that is built with Apple's sign-in shows its button above GitHub's, wherever somebody signs in", { skip }, async (t) => {
  const { h, a, to, shots, pairs } = await scene(t, ["APPLE_SIGN_IN=YES"]), ways = async () => (await h.screen()).filter((e) => e.kind === "button" && /^Continue with/.test(e.name)).map((e) => [e.name, ...e.at.slice(2)]);
  await pairs();
  await h.tap("Use it away from home");
  await h.sees("slash-rc Cloud needs an account: studio goes into yours. You sign in with Apple or GitHub, once for all your computers.", 5e3, "text");
  const [first, ...others] = await ways();
  assert.deepEqual([first, ...others].map(([name, ...size]) => [name, ...size.map(Math.round)]), ["Apple", "GitHub", "Apple", "GitHub"].map((by) => [`Continue with ${by}`, ...first.slice(1).map(Math.round)]));
  h.set("content_size", "accessibility-extra-extra-extra-large");
  await sleep(1500);
  assert.equal(Math.round((await ways())[0][2]), 78); // Apple's own letters don't grow by themselves
  h.set("content_size", "large");
  await sleep(1500);
  await shots("14-apple", "Continue with GitHub");
  await to("Your slash-rc account", "text");
  assert.deepEqual(a.heard, []);
});
