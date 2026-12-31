// The iPhone app on a simulated iPhone, and a hand that taps it (Hand/Hand.swift). It needs Xcode. Nothing of it shows on this Mac's
// screen, and nothing is signed with anybody's account.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sleep, until } from "../../test/support/daemon.mjs";

const IOS = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
export const APP = "ai.slash-rc.app.trial";
const BUILD = process.env.BUILD || "Debug"; // or Release: the app as it goes onto a real iPhone
const XCODE = ["-project", path.join(IOS, "SlashRC.xcodeproj"), "-scheme", "SlashRC", "-configuration", BUILD, "-derivedDataPath", path.join(IOS, ".build", "app"), "-jobs", "4"];

const run = (...a) => {
  const r = spawnSync("xcrun", a, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`${a.slice(0, 3).join(" ")}: ${r.stderr || r.stdout.split("\n").filter((l) => /error/.test(l)).join("\n")}`);
  return r.stdout;
};
// Small programs of ours for what Node can't do with a picture: Read.swift, Photo.swift and Film.swift.
const program = (name, ...a) => {
  const file = path.join(IOS, ".build", name.toLowerCase());
  fs.mkdirSync(path.dirname(file), { recursive: true }); // nobody has built the app here yet
  if (!fs.existsSync(file)) run("swiftc", "-suppress-warnings", path.join(IOS, "test", `${name}.swift`), "-o", file);
  const r = spawnSync(file, a, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${name}: ${r.stderr}`);
  return r.stdout.trim();
};
export const photo = (file) => program("Photo", "make", file); // as an iPhone makes it
export const film = (file, seconds, picture, sound) => program("Film", file, String(seconds), picture, ...(sound ? ["sound"] : [])); // one that plays: a walk down that picture
export const about = (file) => JSON.parse(program("Photo", "about", file)); // what is in one that has arrived

export class Hand {
  // device: the id of a simulated iPhone, which nothing else uses. If it isn't running it is started, and shut down in the end. settings: of
  // the build, NAME=value.
  static async start(device, { build = true, settings = [] } = {}) {
    const h = new Hand();
    Object.assign(h, { device, orders: [], asking: null });
    if (build) run("xcodebuild", ...XCODE, "-destination", `id=${device}`, "build-for-testing", ...settings);
    h.isOurs = !run("simctl", "list", "devices", "booted").includes(device);
    if (h.isOurs) run("simctl", "boot", device);
    // Left to itself, its system fetches more than a gigabyte of voices and language models. Nothing here needs those. And without the one
    // that fetches, the last two look for it thousands of times a second.
    const service = (how, name) => spawnSync("xcrun", ["simctl", "spawn", device, "launchctl", how, `user/foreground/com.apple.${name}`]).status === 0;
    for (const name of ["mobileassetd", "nsurlsessiond", "appstored", "cloudd"]) {
      await until(() => service("disable", name), "the simulated iPhone to start", 60e3);
      service("bootout", name);
    }
    run("simctl", "bootstatus", device);
    // Something that never stops moving would make the hand wait for it.
    run("simctl", "spawn", device, "defaults", "write", "com.apple.Accessibility", "ReduceMotionEnabled", "-bool", "true");
    h.server = http.createServer((q, r) => {
      let body = "";
      q.on("data", (b) => { body += b; }).on("end", () => {
        const said = JSON.parse(body || "{}"), was = h.doing;
        h.doing = null;
        if (was) said.error ? was.reject(new Error(said.error)) : was.resolve(said.ok);
        h.asking = r;
        h.next();
      });
    });
    await new Promise((ok) => h.server.listen(0, "127.0.0.1", ok));
    let log = "";
    h.child = spawn("xcrun", ["xcodebuild", ...XCODE, "-destination", `id=${device}`, "test-without-building"], { env: { ...process.env, TEST_RUNNER_HAND: `http://127.0.0.1:${h.server.address().port}/` }, stdio: ["ignore", "pipe", "pipe"] });
    for (const s of [h.child.stdout, h.child.stderr]) s.on("data", (b) => { log = (log + b).slice(-20000); });
    h.child.on("exit", () => { h.over = true; for (const o of [h.doing, ...h.orders]) o?.reject(new Error(`the hand is gone:\n${log.slice(-3000)}`)); });
    await until(() => { if (h.over) throw new Error(`the hand didn't start:\n${log.slice(-3000)}`); return h.asking; }, "the hand", 180e3);
    return h;
  }

  next() {
    if (!this.asking || this.doing || !this.orders.length) return;
    this.doing = this.orders.shift();
    this.asking.end(JSON.stringify(this.doing.order));
    this.asking = null;
  }

  do(what, more = {}) {
    return new Promise((resolve, reject) => {
      if (this.over) return reject(new Error("the hand is gone"));
      this.orders.push({ order: { do: what, ...more }, resolve, reject });
      this.next();
    });
  }

  tap(name, more) { return this.do("tap", { name, ...more }); }
  // The button of that name that is on, wherever another one of the same name is off.
  async press(name) {
    const [x, y, w, height] = (await until(async () => (await this.screen()).findLast((e) => e.kind === "button" && e.name === name && e.on) || void (await sleep(150)), `${name} to be on`, 8e3)).at;
    return this.do("point", { at: [x + w / 2, y + height / 2] });
  }
  // The first screen has that behind a line, and the page for one more computer hasn't.
  async pastes() {
    if (!(await this.screen()).some((e) => e.name === "Paste")) { await this.tap("Other ways"); await this.sees("Paste"); await sleep(400); }
    await this.tap("Paste");
  }
  // From the list: to where the code of one more computer is scanned or pasted.
  async adds() {
    await this.tap("Connections");
    await this.tap("Add a computer, a phone or a chat app", { wait: 10 });
    await this.tap("Scan the code", { wait: 10 });
    await this.sees("Pair another computer");
  }
  // From the list: the page of a computer, by how its line begins.
  async computer(name) {
    await this.tap("Connections");
    await this.tap(name, { part: true, wait: 10 });
    await this.sees("Unpair this phone", 5e3, "button");
  }
  // The button at the top right: of the list, or of a session, whichever is there once the screen has settled.
  async menu() { await sleep(900); await this.tap((await this.sees(/^(Settings|Session menu)$/, 10e3, "button")).name); }
  write(text, more) { return this.do("write", { text, part: true, kind: "line", ...more }); }
  // Opens the system's own screen for photos and taps some there. It shows the newest first, and its own buttons lie over the lower edge: what lies
  // further down is brought up before. which: a number counts from the first one that shows, a pattern is about the name.
  async choose(...which) {
    await this.tap("Add a picture");
    await this.tap("Photos", { wait: 5 });
    await this.sees("Done", 15e3, "button");
    await sleep(1500);
    for (const one of which) {
      let at;
      for (let i = 0; i < 20 && !(at?.[1] < 560); i++) {
        if (i) { await this.do("swipe", { from: [0.5, 0.6], to: [0.5, 0.4], slow: true }); await sleep(700); }
        const all = (await this.screen()).filter((e) => e.kind === "image" && /^(Photo|Screenshot), /.test(e.name)), e = typeof one === "number" ? all[one] : all.find((x) => one.test(x.name));
        at = e && [e.at[0] + e.at[2] / 2, e.at[1] + e.at[3] / 2];
      }
      await this.do("point", { at });
      await sleep(500);
    }
  }
  // What is on the screen: { kind, name, value, on, picked, at: [x, y, w, h], in: [from, to] }. `in`: where on the screen it can show, inside of
  // what it scrolls in.
  screen() { return this.do("screen"); }
  // Waits for something on it, by its name or a pattern, and returns that.
  sees(what, ms = 15e3, kind = null) {
    const is = (e) => (what instanceof RegExp ? what.test(e.name) || what.test(e.value) : e.name === what) && (!kind || e.kind === kind);
    return until(async () => { const e = (await this.screen()).find(is); if (!e) await sleep(150); return e; }, String(what), ms);
  }
  async gone(what, ms = 15e3) {
    await until(async () => !(await this.screen()).some((e) => (what instanceof RegExp ? what.test(e.name) : e.name === what)) || void (await sleep(150)), `${what} to go`, ms);
  }

  simctl(...a) { return run("simctl", a[0], this.device, ...a.slice(1)); }
  // Deletes the app, and installs it again.
  again() {
    this.simctl("uninstall", APP);
    this.simctl("install", path.join(IOS, ".build", "app", "Build", "Products", `${BUILD}-iphonesimulator`, "SlashRC.app"));
  }
  // What lies in the app's folder on the phone.
  files() {
    const dir = this.simctl("get_app_container", APP, "data").trim();
    return fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => { const file = path.join(e.parentPath, e.name); return { name: path.relative(dir, file), size: fs.statSync(file).size }; });
  }
  // what: appearance light|dark, content_size large|accessibility-extra-extra-extra-large…, increase_contrast enabled|disabled
  set(what, to) { this.simctl("ui", what, to); }
  shot(file) { this.simctl("io", "screenshot", "--type=png", file); }
  // What a person reads there, line by line, and so in which order the letters stand.
  read() {
    const picture = path.join(IOS, ".build", "read.png");
    this.shot(picture);
    return program("Read", picture).split("\n");
  }
  // Pastes, as somebody does who copied it elsewhere.
  copy(text) { spawnSync("xcrun", ["simctl", "pbcopy", this.device], { input: text }); }
  // The same with a picture, a PNG.
  copyPicture(file, words) { return this.do("copy", { picture: fs.readFileSync(file).toString("base64"), words }); } // words: the same in words, as from a spreadsheet

  async close({ off = this.isOurs } = {}) {
    if (!this.over) await Promise.race([this.do("end").catch(() => {}), sleep(5000)]);
    this.child.kill();
    this.server.close();
    this.server.closeAllConnections();
    if (off) run("simctl", "shutdown", this.device);
  }
}
