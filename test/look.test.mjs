// One look in every place that has it: the values of web/look.css, day and night, and what stands next to what.
import "./support/home.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { askCard, doneCard, questionCard } from "../lib/chat/cards.mjs";
import * as discord from "../lib/chat/discord.mjs";
import * as gchat from "../lib/chat/gchat.mjs";
import * as slack from "../lib/chat/slack.mjs";
import * as teams from "../lib/chat/teams.mjs";
import * as telegram from "../lib/chat/telegram.mjs";
import { ROOT } from "./support/daemon.mjs";
import * as onDiscord from "./support/discord.mjs";
import * as onGoogleChat from "./support/gchat.mjs";
import * as onSlack from "./support/slack.mjs";
import * as onTeams from "./support/teams.mjs";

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
    ink: ["paper", "panel", "quiet", "said", "field", "wrong-ground"], soft: ["paper", "panel", "quiet", "said"], hint: ["field", "paper", "quiet"], "on-ink": ["ink", "ink-over"],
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

// What each chat app shows of a card, without its own signs for how that looks. shown: what an app makes of a message.
const everywhere = (card, shown = (m) => m) => Object.entries({
  Slack: onSlack.look(shown(slack.draw(card))).join("\n"),
  Teams: ((m) => [onTeams.look(m), ...onTeams.inputs(m.attachments[0].content).map((x) => x.label)].join("\n"))(shown(teams.draw(card))),
  "Google Chat": ((m) => [onGoogleChat.seen(m), ...onGoogleChat.widgets(m).map((w) => w.textInput?.label || ""), ...onGoogleChat.buttons(m)].join("\n"))(shown(gchat.draw(card, { topic: "x" }))),
  Discord: onDiscord.look(shown(discord.draw(card, { user: onDiscord.ADA.id }))),
  Telegram: ((m) => `${m.text}\n${(m.reply_markup?.inline_keyboard || []).flat().map((b) => b.text).join("\n")}`)(telegram.draw(card)),
}).map(([app, text]) => [app, text.replace(/[*`\u200b]/g, "").replace(/\u00a0/g, " ")]);
// Blank space run together, as on a web page, wherever there's no box to keep it.
const together = (x, box = false) => {
  if (typeof x === "string") return box ? x : x.split("```").map((s, i) => (i % 2 ? s : s.replace(/[ \t]+/g, " "))).join("```");
  if (Array.isArray(x)) return x.map((y) => together(y, box));
  return x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, together(v, box || x.type === "rich_text_preformatted")])) : x;
};
const session = { title: "atlas", harness: { id: "claude", app: "Claude Code", who: "Claude" } };

test("every chat app shows a request's parts in the same order, and in the same words", () => {
  const input = { command: "npm run deploy", description: "Ships it", timeout: 60000, dangerouslyDisableSandbox: true };
  const card = askCard({ id: "aaaaaaaaaaaa", ask: "permission", tool: "Bash", input, rule: "Bash(npm run *)", cwd: "/work/atlas", agent: "deployer", agentOnly: true, expires: 1.8e12 }, session, 5000);
  const parts = [
    "Run this command?", "Runs outside the sandbox.", "npm run deploy", "Claude says", "Ships it", "Waits at most", "60 seconds", "Bash in atlas, /work/atlas", "Asked by a subagent, deployer. Deny ends only that one.",
    "“Allow for this session” also allows, until the session ends:", "Bash(npm run *)", "Or write here what Claude should do instead: that counts as “Deny”. Claude asks at the computer too: the first answer counts.",
    "Deny", "Allow once", "Allow for this session", "Answer at the computer",
  ];
  for (const [app, text] of everywhere(card)) {
    let at = 0;
    for (const part of parts) {
      const next = text.indexOf(part.replace(/\*/g, ""), at);
      assert.ok(next >= 0, `${app}: “${part}” isn't there, or not after what comes before it:\n${text}`);
      at = next + part.replace(/\*/g, "").length;
    }
    assert.doesNotMatch(text, /Command/, `${app}: the question says already what that is`);
  }
});

test("every chat app shows the lines and the blank space of a rule, a parameter and a folder", () => {
  const input = { command: "ls", description: "Lists it.  Then goes on", "an odd\nname": "x   y", note: "one\n  two" }, rec = { id: "aaaaaaaaaaaa", ask: "permission", tool: "Bash", input, cwd: "/work/a  b\nc" };
  for (const [rule, there] of [["Bash(echo ok\nrm -rf   build *)", "ends:\nBash(echo ok\nrm -rf   build *)"], ["Bash(rm -rf   build *)", "Bash(rm -rf   build *)"]]) {
    for (const [app, text] of everywhere(askCard({ ...rec, rule }, session, 5000), together)) {
      const seen = text.replace(/^(?:code|small) |\|/gm, ""); // a box and small print, as some of these write it
      for (const part of [there, "Lists it.  Then goes on", "an odd⟦U+000A line break⟧name: x   y", "one\n  two", "/work/a  b⟦U+000A line break⟧c"]) assert.ok(seen.includes(part.replace(/\*/g, "")), `${app}: ${JSON.stringify(part)} isn't there:\n${seen}`);
    }
  }
});

test("a card that is over says in every chat app that there was more than its one line", () => {
  const card = askCard({ id: "aaaaaaaaaaaa", ask: "permission", tool: "Bash", input: { command: "cd   build\nrm -rf ../data\n\ngit push --force" } }, session, 5000), done = doneCard(card, { how: "allowed", by: { id: "ada" } }, "ada");
  for (const [app, text] of everywhere(done, together)) assert.match(text, /Run this command\?\n(?:code )?cd   build ⟦… and 2 more lines⟧\nAllowed/, app);
});

test("every chat app says how somebody's own words get to a request, and what it can't show", () => {
  const ask = (reply, more) => askCard({ id: "aaaaaaaaaaaa", ask: "permission", tool: "Bash", input: { command: "ls" }, cwd: "/work/atlas" }, { ...session, ...more }, 5000, reply);
  const question = (reply, q) => questionCard({ id: "aaaaaaaaaaaa", ask: "question", input: { questions: [{ question: "Which one?", options: [{ label: "Red" }, { label: "Blue" }], ...q }] } }, session, [new Set()], reply);
  const several = { multiSelect: true }, none = { options: [] }, preview = { options: [{ label: "Red", preview: "┌──┐" }, { label: "Blue" }] };
  const PREVIEWS = "The choices have previews that can't be shown here. You can see them in slash-rc on your phone, or at the computer.", instead = "what Claude should do instead: that counts as “Deny”.";
  // In Slack's threads nobody can reply to one message alone, so that is another sentence. Where there is a field for their words, that is enough.
  for (const [card, there, but = {}] of [
    [ask(), `Or write here ${instead}`],
    [ask(true), `Or reply to this message with ${instead}`, { Slack: `Or, once nothing else is asked here, write ${instead}` }],
    [question(), "Or write an answer of your own here."],
    [question(true), "Or reply to this message with an answer of your own.", { Slack: "Or, once nothing else is asked here, write an answer of your own." }],
    [question(false, none), "Write your answer here.", { Teams: "Your answer" }],
    [question(true, none), "Reply to this message with your answer.", { Slack: "Once nothing else is asked here, write your answer.", Teams: "Your answer" }],
    [question(true, several), "Something else", { Telegram: "If you reply to this message, your words are sent at once, along with what you chose." }],
    [question(false, several), "Something else", { Slack: "Or write an answer of your own here.", Telegram: "What you write here is sent at once, along with what you chose." }],
    [question(false, preview), PREVIEWS], [question(true, { ...several, ...preview }), PREVIEWS],
  ]) for (const [app, text] of everywhere(card)) assert.ok(text.includes(but[app] || there), `${app}: ${but[app] || there}\n${text}`);
  for (const [card, not] of [[ask(false, { inbox: false }), /instead|write|reply/i], [ask(true, { inbox: false }), /instead|write|reply/i], [question(), /preview/]]) for (const [app, text] of everywhere(card)) assert.doesNotMatch(text, not, app);
});

test("the chat apps' colours are from the look, too", () => {
  const [, call, well, edge] = /^const COLOR = \{ call: 0x(\w{6}), well: 0x(\w{6}), edge: 0x(\w{6}) \};/m.exec(read("lib/chat/discord.mjs"));
  assert.deepEqual([call, well, edge].map((hex) => `#${hex}`), [day.call, day["well-dot"], day.edge]);
  assert.equal(/background_color: "(#\w+)"/.exec(read("lib/chat/slack.mjs"))[1], day.ink);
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
