// What a pairing code holds, and what is made of it. test/away.test.mjs pairs with one.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import "./support/home.mjs";
import { wordsOf } from "../lib/cloud/names.mjs";
import { encode, toTerminal } from "../lib/qr.mjs";
import { claimOf, codeKeys, readCode, writeCode } from "../web/pair-code.js";

const APP = "https://app.slash-rc.ai/", ROOM = "r".repeat(22), SECRET = Uint8Array.from({ length: 32 }, (_, i) => i), KEY = "h9-Fh4AahUPR8LJprtUa5xV4iOpGGkCF_4tFoYTvFYs";
const WRITTEN = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";

test("a code is the app's address, a room and a secret, and reads back as it was written", () => {
  const code = writeCode(APP, ROOM, SECRET);
  assert.equal(code, `${APP}#c=1.${ROOM}.${WRITTEN}`);
  const read = readCode(code);
  assert.deepEqual({ ...read, id: null }, { id: null, room: ROOM, secret: SECRET });
  assert.match(read.id, /^[A-Za-z0-9_-]{12}$/);
  for (const text of [`  ${code}  `, code.slice(code.indexOf("#")), `${code} and more`]) assert.deepEqual(readCode(text), read, text);
  for (const text of ["", null, undefined, code.slice(0, -1), `${code}x`, code.replace("#c=1", "#c=2"), code.replace("#", "?"), `${APP}#c=1.${ROOM}`]) assert.equal(readCode(text), null, String(text));
});

test("a computer that is in no account also says how its key begins, and the phone has its two words from that", () => {
  const code = writeCode(APP, ROOM, SECRET, KEY), read = readCode(code);
  assert.equal(code, `${writeCode(APP, ROOM, SECRET)}.h9-Fh4Aa`);
  assert.deepEqual(read, { ...readCode(writeCode(APP, ROOM, SECRET)), computer: "h9-Fh4Aa" });
  assert.deepEqual([wordsOf(read.computer), wordsOf(KEY)], ["modern telescope", "modern telescope"]);
  for (const more of [".", ".short", ".toolong89", ".h9-Fh4A+"]) assert.deepEqual(readCode(writeCode(APP, ROOM, SECRET) + more), readCode(writeCode(APP, ROOM, SECRET)), `${more} is none`);
});

test("an app from before that reads such a code as it always did", () => {
  const code = writeCode(APP, ROOM, SECRET, KEY);
  const before = [/#c=1\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/, /(https?:\/\/[^\/\s#?]+)[^\s#]*#c=1\.([A-Za-z0-9_\-]{22})\.([A-Za-z0-9_\-]{43})(?![A-Za-z0-9_\-])/]; // the web app's, and PairCode.swift's
  for (const one of before) assert.deepEqual(one.exec(code).slice(-2), [ROOM, WRITTEN]);
});

test("with it the code still fits into a terminal of 24 rows", () => {
  const rows = (text) => toTerminal(encode(text, { ecl: "M" })).split("\n").length; // as lib/pairpage.mjs draws it
  const [without, with_] = [writeCode(APP, ROOM, SECRET), writeCode(APP, ROOM, SECRET, KEY)];
  assert.deepEqual([without.length, rows(without), with_.length, rows(with_)], [95, 23, 104, 23]);
  assert.equal(rows(`${with_}xyz`), 25, "three characters more would be too many");
});

test("a code stands for two keys and a claim, each a secret of its own, by HKDF as anybody has it", () => {
  const by = (info) => Buffer.from(crypto.hkdfSync("sha256", SECRET, "slash-rc pair v1", info, 32)), { psk, route } = codeKeys(SECRET);
  assert.deepEqual([Buffer.from(psk), Buffer.from(route.seed), Buffer.from(claimOf(SECRET), "base64url")], [by("psk"), by("route"), by("claim")]);
  assert.equal(claimOf(SECRET), "cf4jdVewBlYP9R3hZvSpEB5aP8oXz2-qttvvCYCYGSg");
  assert.equal(crypto.createHash("sha256").update(claimOf(SECRET)).digest("base64url"), "2ElCwoMh5DiWaMOi5K4rk8HnEyf2S28uu0Mx26G5rRE", "what the phone says of it");
  assert.equal(new Set([psk, route.seed, SECRET].map((one) => Buffer.from(one).toString("base64url")).concat(claimOf(SECRET), readCode(writeCode(APP, ROOM, SECRET)).id)).size, 5);
});
