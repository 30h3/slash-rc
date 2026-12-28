// What somebody can do to the iPhone app from outside: a computer that was taken over, or whoever else answers at its address.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { sleep, tempDir, until } from "../../test/support/daemon.mjs";
import { png } from "../../test/support/pictures.mjs";
import { Phone } from "./phone.mjs";
import { build, weighs } from "./program.mjs";
import { KEY, entry, somebody, taken } from "./somebody.mjs";
import { toast } from "./world.mjs";

const skip = build() || false;
const said = (p, text) => p.sees((x) => x.items.find((i) => i.text === text && i.state !== "sending"), `what became of "${text}"`, 20e3);

test("numbers and names that make no sense: the phone goes on, and shows what can be shown", { skip }, async (t) => {
  const name = `  A\u0000\u202e name\n${"o\u0301\u0302".repeat(1e5)}`;
  for (const n of [1e300, -1e300, 2 ** 63, -1, 0.5]) {
    const p = new Phone();
    await taken(p, t, {
      hello: { computer: name, api: 1, pictures: { most: n, bytes: n, piece: n }, device: { id: "aaaaaaaaaaaa", name, pairedAt: n } },
      session: { title: name, cwd: `/${name}`, state: "working", turn: n, helpers: n, lastActivity: n, waits: { ask: "permission", text: "ls", since: n, count: n } },
      records: [
        { id: "u", kind: "user", text: "Hello" }, { id: "t", kind: "turn", ms: n, helpers: n },
        { id: "p", kind: "ask", state: "open", ask: "permission", tool: "Bash", input: { command: "ls" }, expires: n, cut: n, after: n, ts: n },
      ],
    });
    const card = await p.card((c) => c.open), c = await p.computer();
    assert.deepEqual([c.state, [...new Intl.Segmenter().segment(c.name)].length, c.name.startsWith("A name o"), card.gist], ["live", 80, true, "ls"], `with ${n}`);
    assert.ok(JSON.stringify(await p.computers()).length < 4000);
    await p.do("unpair").catch(() => {});
  }
});

test("a computer that never has a picture, however often it gets it, and one that shows one without an end", { skip }, async (t) => {
  const file = path.join(tempDir(), "one.png");
  fs.writeFileSync(file, png(700, 500, { at: () => [0, 1, 2].map(() => Math.random() * 256) }));
  const limits = (more) => ({ pictures: { most: 6, bytes: 5 << 20, piece: 128 << 10, ...more } }), has = (have) => ({ status: 409, body: { error: "Not that one", code: "piece", have } });
  for (const [what, piece, answer, most] of [
    ["-1 of them", 128 << 10, () => has(-1), 1],
    ["none of them, again and again", 128 << 10, (b) => (b.n === 0 ? { body: { have: 1 } } : has(0)), 8],
    ["more than there are", 128 << 10, () => ({ body: { have: 2 ** 62 } }), 9],
    ["pieces larger than numbers go", 2 ** 63 - 1024, (b) => ({ body: { have: b.n + 1 } }), 2],
  ]) {
    let pieces = 0;
    const p = new Phone();
    await taken(p, t, { hello: limits({ piece }), on: (url, b) => (/\/picture$/.test(url) ? (pieces++, answer(b)) : undefined) });
    await p.do("attach", { files: [file] });
    await p.sees((x) => x.pictures[0]?.ready, "it to be ready");
    await p.do("send", { text: "Look" });
    await until(async () => (await p.screen()).items.every((i) => i.state !== "sending"), `the end of it (${what})`, 30e3);
    assert.ok(pieces >= 1 && pieces <= most, `${what}: ${pieces} pieces`);
    await p.do("unpair").catch(() => {});
  }

  const none = new Phone();
  await taken(none, t, { hello: limits({ piece: 1 }) });
  assert.equal((await none.screen()).takesPictures, false, "in pieces of one letter it would never be there");

  // One to look at: no more of it than a picture may have, however many pieces the computer says there are.
  const part = Buffer.alloc(1 << 20, 1).toString("base64url");
  for (const [of, most] of [[1000, 6], [1e300, 6], [0, 1], [-1, 1]]) {
    let pieces = 0;
    const p = new Phone();
    await taken(p, t, {
      hello: limits(), records: [{ id: "u", kind: "user", via: "phone", text: "Look", pictures: [{ id: "abcdefghijkl", type: "image/png" }] }],
      on: (url) => (/\/picture$/.test(url) ? { body: { id: "abcdefghijkl", type: "image/png", n: pieces++, of, data: part } } : undefined),
    });
    await assert.rejects(p.do("look", { picture: "abcdefghijkl", whole: true }), of > 1 ? /too big to show here|didn't arrive as it was sent/ : /didn't arrive as it was sent/);
    assert.ok(pieces <= most, `${pieces} of ${of}`);
    await p.do("unpair").catch(() => {});
  }
});

// Whoever answers can't open what was sent, or hasn't, or has a fault. So whether it was done nobody knows, and nothing may say that it wasn't.
test("only the computer's own no is one: in the clear, or without a code, a message may have arrived", { skip }, async (t) => {
  const p = new Phone(), clear = (status, body, head = {}) => (b, res) => { res.writeHead(status, head).end(JSON.stringify(body)); };
  let how, arrived = false;
  const c = await taken(p, t, { on: (url, b, res) => {
    if (/\/send$/.test(url)) return how(b, res);
    if (!/\/check$/.test(url)) return;
    if (!arrived) return { status: 500, body: { error: "slash-rc ran into an error." } };
    c.say("sync", { sid: "s", epoch: "e", from: 1, c: 2, put: [], del: b.ids, older: "none" }); // it has gone into the conversation
    return { body: { taken: b.ids } };
  } });
  for (const [what, answer] of Object.entries({
    "a no in the clear": clear(409, { error: "This session is closed.", code: "gone" }), "that it isn't paired": clear(401, { error: "This phone isn't paired any more.", code: "unpaired" }),
    "too many": clear(429, { error: "Slow down", code: "throttled" }), "a yes in the clear": clear(200, { ok: true }), "somewhere else": clear(307, {}, { Location: "/api/elsewhere" }),
    "a fault": () => ({ status: 500, body: { error: "slash-rc ran into an error." } }), "heard already": () => ({ status: 401, body: { error: "That request was already received.", stale: true } }),
  })) {
    how = answer;
    arrived = false;
    await p.do("send", { text: what });
    const { state, words } = await said(p, what);
    assert.deepEqual([state, words, (await p.screen()).draft, await p.toasts()], ["unsure", "No answer from your computer. Checking whether it arrived…", "", []], what);
    await until(async () => (await p.computer()).state === "live" && c.asked.at(-1).endsWith("/check"), "it to ask the computer, once it is connected");
    arrived = true;
    await p.sees((x) => !x.items.some((i) => i.text === what), `it to be known (${what})`, 10e3);
  }
  assert.ok(!c.asked.includes("/api/elsewhere"));
  // Its own, with a code, whatever the number says. The words are back in the box.
  for (const status of [409, 500, 507]) {
    how = () => ({ status, body: { error: "There is no room for it.", code: "room" } });
    await p.do("send", { text: `No room ${status}` });
    await p.sees((x) => x.draft === `No room ${status}` && !x.items.some((i) => i.text === x.draft), "the words back in the box");
    assert.deepEqual(await toast(p, /no room/), ["Not sent", "There is no room for it."]);
  }
});

test("nothing without an end is kept: neither an event, nor an answer, nor a refusal", { skip }, async (t) => {
  const part = Buffer.alloc(1 << 20, 97), room = (res) => new Promise((r) => { const go = () => { res.off("drain", go).off("close", go); r(); }; res.on("drain", go).on("close", go); });
  for (const [what, begin, most] of [["an event", (res) => res.writeHead(200).write("data: "), 40], ["blank lines", (res) => res.writeHead(200).write("\n\n"), Infinity], ["a refusal", (res) => res.writeHead(403), 24]]) {
    const p = new Phone(), some = what === "blank lines" ? Buffer.alloc(1 << 20, 10) : part;
    let sent = 0, ended = 0;
    const base = await somebody(t, async (url, body, res) => {
      if (ended || url !== "/api/stream") return res.destroy();
      begin(res);
      res.on("close", () => { ended++; });
      for (; sent < 200 && !res.destroyed; sent++) if (!res.write(some)) await room(res);
      res.end();
    });
    await p.do("add", { entry: entry(base) });
    const before = weighs();
    await p.do("connect");
    await until(() => ended, `the phone to have enough of ${what}`, 30e3);
    assert.ok(sent <= most, `${what}: ${sent} MB`);
    assert.ok(weighs() - before < 150, `${what}: from ${before} to ${weighs()} MB`);
    await p.do("unpair").catch(() => {});
  }
  // The same to something that was asked.
  const p = new Phone();
  let sent = 0;
  await taken(p, t, { on: async (url, b, res) => {
    if (!/\/send$/.test(url)) return; // and to whether it has the message it says no
    res.writeHead(200);
    for (; sent < 200 && !res.destroyed; sent++) if (!res.write(part)) await room(res);
    res.end();
  } });
  await p.do("send", { text: "Hello" });
  await p.sees((x) => x.items.some((i) => i.text === "Hello" && i.state === "notsent"), "it to say that this wasn't sent", 15e3); // once the computer was asked
  assert.ok(sent <= 40, `${sent} MB`);
});

test("whoever answers at a computer's address can't send the phone on to another one", { skip }, async (t) => {
  const went = [], there = await somebody(t, (url, body, res) => { went.push(url); res.writeHead(200).end("{}"); }), key = KEY.toString("base64url");
  for (const status of [302, 307, 308]) {
    const asked = [], p = new Phone(), here = await somebody(t, (url, body, res) => { asked.push(url); res.writeHead(status, { Location: `${there}${url}` }).end(); });
    await assert.rejects(p.pair(`${here}/#p=aaaaaaaaaaaa.${key}`));
    // Through Cloud: which relay it is, and then that one.
    await assert.rejects(p.pair(`${here}/#c=1.${"A".repeat(22)}.${"A".repeat(43)}`));
    await assert.rejects(p.pair(`${here}/#c=1.${"A".repeat(22)}.${"A".repeat(43)}`, { relay: `${here.replace("http", "ws")}/v1` }));
    await p.do("add", { entry: entry(here) });
    p.on = p.news.findLast((n) => n.e === "added").on;
    await p.do("connect");
    await until(() => asked.includes("/api/stream"), "the phone to ask for the stream");
    await until(async () => ["retry", "down"].includes((await p.computer()).state), "it to give that up");
    assert.deepEqual([...new Set(asked)].sort(), ["/api/pair", "/api/stream", "/release.json", "/v1"], status);
    await p.do("unpair").catch(() => {});
  }
  assert.deepEqual(went, []);
});
