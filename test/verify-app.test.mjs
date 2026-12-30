// What somebody can do with a hosted app from the outside: compare it with a checkout, and keep what it serves before it's switched off.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { buildApp, sha256 } from "../tools/build-app.mjs";
import { saveApp, verifyApp } from "../tools/verify-app.mjs";
import { tempDir } from "./support/daemon.mjs";

const origin = "https://app.example.invalid", AT = { relay: "wss://relay.example.invalid/v1", origin };
// A server made of a build and some changes to it.
function server(changes = {}, more = {}) {
  const app = buildApp({ ...AT, ...more }), files = new Map([...app.files, ["/", app.files.get("/index.html")], ...Object.entries(changes)]);
  const asked = [];
  return { app, asked, get: async (url) => {
    assert.ok(url.startsWith(`${origin}/`), url);
    const route = url.slice(origin.length), body = files.get(route);
    asked.push(route);
    const cache = body === undefined ? "no-store, no-transform" : route.startsWith("/r/") ? "public, max-age=31536000, immutable" : "no-cache, no-transform";
    return new Response(body ?? "nothing here", { status: body === undefined ? 404 : 200, headers: { "cache-control": cache, ...app.serve.headers, ...app.serve.files[route] } });
  } };
}

test("an app that is this checkout's passes, and one with another line in it doesn't", async () => {
  assert.deepEqual((await verifyApp(origin, server())).wrong, []);
  const s = server(), entry = `/r/${s.app.release}/app.js`;
  const changed = await verifyApp(origin, server({ [entry]: `${s.app.files.get(entry)}\n// more\n` }));
  assert.deepEqual(changed.wrong, [`${entry}: not the file this checkout gives`]);
});

test("an app that signs somebody in says at which account service. One that doesn't say so doesn't pass", async () => {
  const signs = { account: "https://account.example.invalid", by: "github" }, s = server({}, signs), r = await verifyApp(origin, s);
  assert.deepEqual([r.wrong, r.account, (await verifyApp(origin, server())).account], [[], signs.account, ""]);
  const { account, by, ...about } = JSON.parse(s.app.files.get("/release.json"));
  const silent = await verifyApp(origin, server({ "/release.json": JSON.stringify(about) }, signs));
  assert.ok(silent.wrong.some((x) => x.includes(`${account}/v1/`)) && silent.wrong.length > 1, `${by}: ${silent.wrong.join("\n")}`);
  const dir = path.join(tempDir("rc-save-"), "kept");
  try {
    const { answers } = await saveApp(origin, dir, s);
    for (const name of ["signin.js", "account.js", "door.js"]) assert.equal(answers[`/r/${s.app.release}/${name}`]?.status, 200, name);
  } finally { fs.rmSync(path.dirname(dir), { recursive: true }); }
});

test("a cache in front that makes browsers keep things longer is noticed, and isn't taken for a changed app", async () => {
  const s = server(), hours = { get: async (url) => {
    const res = await s.get(url);
    if (/\.js$/.test(url) && !/immutable/.test(res.headers.get("cache-control"))) res.headers.set("cache-control", "max-age=14400, no-transform"); // Cloudflare, as it comes
    return res;
  } };
  assert.deepEqual((await verifyApp(origin, s)).kept, []);
  const { wrong, kept } = await verifyApp(origin, hours);
  assert.deepEqual(wrong, []);
  assert.deepEqual(kept, ["a file that isn't there: 404, max-age=14400, no-transform", "/sw.js: max-age=14400, no-transform"]);
});

test("what a changed app serves can be kept, with the files that only it has", async () => {
  const dir = path.join(tempDir("rc-save-"), "kept"), clean = server(), entry = `/r/${clean.app.release}/app.js`;
  const s = server({ [entry]: `import "./extra.js";\nimport "https://elsewhere.example.invalid/x.js";\n${clean.app.files.get(entry)}`, [`/r/${clean.app.release}/extra.js`]: 'fetch("../../../../../../oops.json");' });
  try {
    const { answers, notFollowed } = await saveApp(origin, dir, s);
    for (const [route, a] of Object.entries(answers)) if (a.status === 200) assert.equal(sha256(fs.readFileSync(path.join(dir, a.file))), a.sha256, route);
    for (const route of clean.app.files.keys()) assert.ok(route === "/index.html" || answers[route]?.status === 200, route);
    assert.match(fs.readFileSync(path.join(dir, answers[`/r/${clean.app.release}/extra.js`].file), "utf8"), /oops/);
    assert.equal(answers["/oops.json"].status, 404, "a name can't leave the folder: the address decides where it ends up");
    assert.ok(answers["/"].headers["content-security-policy"].includes(AT.relay));
    assert.ok(notFollowed.includes("https://elsewhere.example.invalid/x.js"), String(notFollowed));
    assert.deepEqual(fs.readdirSync(path.dirname(dir)), ["kept"]);
    assert.ok(fs.readdirSync(dir).every((f) => /^(\d{3}-[\w.-]+\.txt|answers\.json)$/.test(f)), "nothing that a double click would run");
    await assert.rejects(saveApp(origin, dir, s), /isn't empty/);
  } finally { fs.rmSync(path.dirname(dir), { recursive: true }); }
});

test("it still keeps what there is when the app isn't recognisable any more", async () => {
  const dir = path.join(tempDir("rc-save-"), "kept");
  try {
    const { answers } = await saveApp(origin, dir, server({ "/release.json": "<html>", "/": '<script src=/evil.js></script>', "/evil.js": "1" }));
    assert.deepEqual([answers["/evil.js"].status, answers["/sw.js"].status, answers["/release.json"].status], [200, 200, 200]);
    const gone = await saveApp(origin, `${dir}2`, { get: async () => { throw Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } }); } });
    assert.deepEqual(gone.answers["/"], { failed: "ECONNREFUSED" });
    // Names that collide on some disks, or that are a file and a folder at once, and an answer without an end.
    let sent = 0;
    const endless = () => new ReadableStream({ pull(c) { sent += 1; c.enqueue(new Uint8Array(1024 * 1024)); } });
    const hard = await saveApp(origin, `${dir}3`, server({ "/": `"/a.js" "/A.js" "/a.js/b.js" "/endless.js"`, "/a.js": "1", "/A.js": "2", "/a.js/b.js": "3", "/endless.js": endless() }));
    assert.deepEqual(["/a.js", "/A.js", "/a.js/b.js"].map((r) => fs.readFileSync(path.join(`${dir}3`, hard.answers[r].file), "utf8")), ["1", "2", "3"]);
    assert.ok(hard.answers["/endless.js"].cutOff && sent < 10, `${sent} MB read`);
  } finally { fs.rmSync(path.dirname(dir), { recursive: true }); }
});
