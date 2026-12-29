// The two words of a computer: the same for ever, on its own screen and on the account's page.
import "./support/home.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { FIRST, SECOND, wordsOf } from "../lib/cloud/names.mjs";

test("a key has the words that it has always had", () => {
  // If this fails, don't change what is expected here: somebody's computer would be called something else from now on.
  for (const [key, words] of [
    ["AAAHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc", "agile accordion"], ["__8HBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc", "zippy zebra"], ["A0UHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc", "amber falcon"],
    ["Af4HBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc", "airy wombat"], ["gEAHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc", "marble eagle"],
    // The public keys of RFC 8032, 7.1, tests 1 to 3.
    ["11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo", "subtle hammock"], ["PUAXw-hDiVqStwqnTRt-vJyYLM8uxJaMwM1V8Sr0Zgw", "famous eagle"], ["_FHNjmIYoaONpH7QAjDwWAgW7RO6MwOsXeuRFUiQgCU", "wooden gazelle"],
  ]) assert.equal(wordsOf(key), words, key);
  assert.equal(crypto.createHash("sha256").update([...FIRST, ...SECOND].join(" ")).digest("hex"), "8fabf6864b6e356db19be7859a45eb4401f2d75410f1e284b7d87c479173a41b", "every word is where it was");
});

test("each byte has a word of its own, and no word can be mistaken for another", () => {
  const far = (a, b) => { // how many letters have to change to make one of the other
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] !== b[j - 1]));
      row = next;
    }
    return row[b.length];
  };
  for (const words of [FIRST, SECOND]) {
    assert.equal(words.length, 256);
    for (const [i, word] of words.entries()) {
      assert.match(word, /^[a-z]{3,9}$/);
      for (const other of words.slice(i + 1)) assert.ok(far(word, other) > 1, `${word} and ${other}`);
    }
  }
  assert.deepEqual(FIRST.filter((word) => SECOND.includes(word)), []);
});

test("the service and the computer can both load it: nothing of Node's is in it", () => {
  for (const file of ["../lib/cloud/names.mjs", "../web/encode.js"]) {
    const text = fs.readFileSync(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(text, /\bnode:|\brequire\(|\bBuffer\b|\bprocess\b/, file);
    assert.deepEqual([...text.matchAll(/^import .* from "(.*)";$/gm)].map((m) => m[1]), file.endsWith("names.mjs") ? ["../../web/encode.js"] : [], file);
  }
});
