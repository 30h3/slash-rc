// Signing in on a simulated iPhone: the tap in Settings, iOS's question, its window with the service's pages, and the way back into the app. The
// service is the real one (accounts/src), on this Mac, and a page of ours stands in for GitHub's, so nothing leaves it. The app is built with
// that service's address, and the simulated iPhone takes its certificate. It needs what screens.test.mjs needs, and forgets the same:
//   SLASH_RC_SIMULATOR=<its id, from: xcrun simctl list> node --test ios/test/signin.test.mjs
// PICTURES=<folder>: each state, by day and by night. LETTERS=large,accessibility-extra-extra-extra-large: in these sizes. STEP=<regular expression>:
// only the steps whose names match, after the first.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { Daemon, sleep, until } from "../../test/support/daemon.mjs";
import { BACK, computer } from "./accounts.mjs";
import { pictures, scene, skip } from "./scene.mjs";

const ONLY = "This iPhone reaches studio only on your home network. Away from home it takes slash-rc Cloud or your own VPN.", ON = "On. This iPhone reaches studio from anywhere, as long as it's awake and online.";

test("signing in on the iPhone", { skip }, async (t) => {
  const { h, a, d, cloud, step, to, press, shots, within, question, inWindow, answers, closes, pastes, pairs } = await scene(t);
  const leaves = () => d.call("POST", "/local/cloud/leave"), signins = () => a.rows("SELECT count(*) AS n FROM signins")[0].n;

  // Two pages: the account stands below what is connected, and the use away from home on the computer's own page over that.
  const account = async (name) => { if ((await h.screen()).some((e) => e.kind === "button" && e.name === "Close")) await h.tap("Close"); await h.tap("Connections"); await to(name); };
  const studio = async (name, kind) => { if (!(await h.screen()).some((e) => e.kind === "button" && e.name === "Close")) await h.computer("studio"); await to(name, kind); };
  const signsOut = async () => { await account("Sign out"); await press("Sign out"); };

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
    await account("Delete account");
    await h.sees("Signed in as octocat (GitHub).", 5e3, "text");
    await shots("5-signed-in", "Sign out");
  });

  await step("signed out, everything stays as it is, and the account is a button away", async () => {
    await press("Sign out");
    await h.sees("Signed in, this phone can let in another one by a number, and add a computer by its code. At home, slash-rc works without an account.", 15e3, "text");
    await until(() => signins() === 0, "the service to hear of it");
    await shots("6-signed-out", "Continue with GitHub");
    await studio(ON, "text");
  });

  await step("a computer that has left its account: iOS's question, the window and GitHub each take a no, and then one tap puts it back", async () => {
    await leaves();
    const LEFT = "On, but studio isn't in a slash-rc account any more. Until it is, this iPhone reaches it only at home.", calmly = async () => {
      await h.sees(`You didn't sign in. ${LEFT}`, 15e3, "text");
      assert.ok(!(await h.screen()).some((e) => /couldn't|didn't work/i.test(e.name)));
    };
    await studio(LEFT, "text");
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
    await signsOut();
    await h.sees("Continue with GitHub", 15e3, "button");
    await leaves();
    await studio("Use it away from home");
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
    await account("Delete account");
    await press("Delete account");
    await h.sees("Delete your account?");
    if (pictures) { await sleep(700); h.shot(path.join(pictures, "10-delete.png")); }
    await h.tap("Keep it");
    await sleep(700);
    assert.deepEqual(a.people(), { octocat: 1 });
    await press("Delete account");
    await h.tap("Delete it");
    await h.sees("Your account is deleted. Your computers stop using Cloud within minutes, or within three days if they can't reach us.", 15e3, "text");
    assert.deepEqual([a.people(), signins()], [{}, 0]);
    await shots("11-deleted", "Continue with GitHub");
    await press("Continue with GitHub");
    await answers("Tell them");
    await h.sees("Signed in as octocat (GitHub).", 30e3, "text");
  });

  await step("whoever has unpaired their last computer finds the way out of their account on the first screen", async () => {
    await studio("Unpair this phone");
    await press("Unpair this phone");
    await h.tap("Unpair");
    await h.sees("All your computers on this phone");
    await shots("12-first-screen", "Sign out");
    await press("Sign out");
    await h.gone("Sign out");
    await h.sees("Continue with GitHub", 5e3, "button");
    assert.equal(signins(), 0);
  });

  await step("a computer that goes by another account service has its own words for it, and no button", async () => {
    const den = await Daemon.start({ ...computer("den"), cloud: { ...cloud, account: "https://account.example.org" } });
    t.after(() => den.stop());
    await den.session("site", { title: "Landing page" });
    await h.do("launch");
    await pastes(den, den.port, /^Landing page/);
    await h.computer("den");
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
  assert.deepEqual([first, ...others].map(([name, ...size]) => [name, ...size.map(Math.round)]), ["Apple", "GitHub"].map((by) => [`Continue with ${by}`, ...first.slice(1).map(Math.round)]));
  h.set("content_size", "accessibility-extra-extra-extra-large");
  await sleep(1500);
  assert.equal(Math.round((await ways())[0][2]), 78); // Apple's own letters don't grow by themselves
  h.set("content_size", "large");
  await sleep(1500);
  await shots("14-apple", "Continue with GitHub");
  await h.tap("Close");
  await h.tap("Connections");
  await to("Continue with Apple");
  assert.deepEqual(a.heard, []);
});
