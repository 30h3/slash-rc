// One look in every place that has it: the values of web/look.css, day and night, and what stands next to what.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./support/daemon.mjs";

const read = (...file) => fs.readFileSync(path.join(ROOT, ...file), "utf8");
const css = read("web/look.css"), [light, dark] = css.split("@media (prefers-color-scheme: dark)");
const tokens = (text) => Object.fromEntries([...text.matchAll(/--([a-z][a-z0-9-]*): ([^;]+);/g)].map((m) => [m[1], m[2]]));
const day = tokens(light), night = { ...day, ...tokens(dark) };

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

test("whatever has to be read can be read, by day and by night", () => {
  const words = {
    ink: ["paper", "panel", "quiet", "said", "field", "wrong-ground"], soft: ["paper", "panel", "quiet", "said"], hint: ["field"], "on-ink": ["ink", "ink-over"],
    "on-computer": ["computer"], "computer-soft": ["computer"], added: ["computer"], removed: ["computer"], "on-call": ["call"], "call-words": ["paper", "panel", "quiet"],
    well: ["paper", "panel", "quiet"], wrong: ["paper", "panel", "quiet", "said", "wrong-ground"],
  };
  const signs = { edge: ["paper", "panel", "field"], focus: ["paper", "panel", "quiet", "field"], call: ["paper", "panel"], "well-dot": ["paper", "panel"], off: ["paper", "quiet"] };
  for (const [when, at] of Object.entries({ day, night })) {
    for (const [pairs, least] of [[words, 4.5], [signs, 3]]) {
      for (const [name, grounds] of Object.entries(pairs)) for (const ground of grounds) assert.ok(contrast(at[name], at[ground]) >= least, `${when}: ${name} on ${ground} has ${contrast(at[name], at[ground]).toFixed(2)}`);
    }
  }
});

test("the app and the pairing page have no colours of their own, and use every one there is", () => {
  const files = [...fs.readdirSync(path.join(ROOT, "web")).filter((f) => /\.(css|js|html)$/.test(f) && f !== "look.css").map((f) => `web/${f}`), "lib/pairpage.mjs"], used = new Set();
  for (const file of files) {
    const text = read(file).replace(/^<meta name="theme-color".*$/gm, "");
    // The QR code is black on white at any hour: cameras expect it.
    assert.deepEqual([...text.matchAll(/(?<![&\w-])#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b|\b(?:rgba?|hsla?)\(/gi)].map((m) => m[0]), file === "lib/pairpage.mjs" ? ["#fff"] : [], file);
    for (const [, name] of text.matchAll(/var\(--([a-z][a-z0-9-]*)/g)) used.add(name);
  }
  assert.deepEqual(Object.keys(day).filter((name) => !used.has(name)), ["on-call"], "in look.css, and nobody's but the icons'");
  const own = new Set(files.flatMap((file) => [...read(file).matchAll(/(?:^|[\s;{"'])--([a-z][a-z0-9-]*)["']?\s*[:,]/g)].map((m) => m[1])));
  assert.deepEqual([...used].filter((name) => !(name in day) && !own.has(name)), [], "used, and nowhere to be found");
});

test("the page around the app is paper too", () => {
  const html = read("web/index.html"), manifest = JSON.parse(read("web/manifest.webmanifest"));
  for (const [scheme, at] of [["light", day], ["dark", night]]) assert.equal(new RegExp(`<meta name="theme-color" content="(#\\w+)" media="\\(prefers-color-scheme: ${scheme}\\)">`).exec(html)[1], at.paper, scheme);
  assert.deepEqual([manifest.background_color, manifest.theme_color], [day.paper, day.paper]);
});

test("the mark stands in black on vermilion on every icon", () => {
  const rgb = (hex) => `(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
  for (const tool of ["tools/app-icons.py", "site/tools/assets.py"]) assert.ok(read(tool).includes(`VERMILION, BLACK = ${rgb(day.call)}, ${rgb(day["on-call"])}`), tool);
  assert.deepEqual([...read("site/src/images/favicon.svg").matchAll(/fill="(#\w+)"/g)].map((m) => m[1]), [day.call, day["on-call"]]);
});

test("DESIGN.md says what is there", () => {
  const [, table, text] = read("DESIGN.md").split(/^---$/m), size = (name) => `${parseFloat(day[name]) * 16}px`;
  const colors = Object.fromEntries([...table.matchAll(/^ {2}([a-z-]+): "(#\w+)"$/gm)].map((m) => [m[1], m[2]]));
  assert.ok(Object.keys(colors).length > 10);
  for (const [name, hex] of Object.entries(colors)) assert.equal(hex, day[name], name);
  const sizes = Object.fromEntries([...table.matchAll(/^ {2}([a-z]+): \{ fontFamily.*fontSize: "(\w+)"/gm)].map((m) => [m[1], m[2]]));
  assert.deepEqual(sizes, { title: size("t6"), question: size("t5"), name: size("t4"), body: size("t3"), second: size("t2"), note: size("t1"), command: size("t3") });
  assert.deepEqual([...table.matchAll(/^ {2}(small|control|card): "(\w+)"$/gm)].map((m) => m[2]), [day.r1, day.r2, day.r3]);
  assert.ok(text.includes("Six sizes: 28, 21, 18, 16, 14 and 13."));
});

test("the website has the same colours under its own names", () => {
  const css = read("site/src/site.css") + read("site/src/cloud.css"), site = Object.fromEntries(Object.entries(tokens(css)).filter(([, value]) => /^#/.test(value)));
  const same = {
    ink: day.ink, "ink-over": day["ink-over"], soft: day.soft, red: day.call, rust: day["call-words"], black: day["on-call"], well: day.well, ember: night.focus, good: day.added,
    terminal: day.computer, "on-terminal": day["on-computer"], "terminal-soft": day["computer-soft"],
    panel: day.paper, line: day.rule, edge: day.edge, quiet: day.quiet, said: day.said, field: day.field, hint: day.hint, off: day.off, "well-dot": day["well-dot"],
  };
  const { paper, rule, read: words, ...rest } = site; // the page is on a warmer paper than the phone, which stands out from it
  assert.deepEqual(rest, same);
  assert.ok(contrast(words, paper) >= 7, `running text on paper: ${contrast(words, paper)}`);
  for (const name of Object.keys(site)) assert.ok(css.includes(`var(--${name})`), `--${name} isn't used`);
});

test("so does the iPhone app", { skip: !fs.existsSync(path.join(ROOT, "ios/App")) }, () => {
  const file = fs.readdirSync(path.join(ROOT, "ios/App"), { recursive: true }).find((f) => path.basename(f) === "Theme.swift");
  // static let callWords = …(0xAB3516, 0xFF9A73): the day's, then the night's.
  const theirs = Object.fromEntries([...read("ios/App", file).matchAll(/\blet (\w+)\b[^\n]*?0x([0-9A-Fa-f]{6})[^\n]*?0x([0-9A-Fa-f]{6})/g)].map((m) => [m[1].replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), [m[2], m[3]].map((x) => `#${x.toLowerCase()}`)]));
  assert.ok(Object.keys(theirs).length > 10, "colours in Theme.swift");
  for (const [name, pair] of Object.entries(theirs)) assert.deepEqual(pair, [day[name], night[name]], name);
});
