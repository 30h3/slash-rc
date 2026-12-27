// How the iPhone app lays out a plan, compared with the web app: the same reader and the same rule, but other code that makes blocks of it.
// A plan says what would run later, so either every word and every sign of it shows, or it stands there as it came.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { render, saysAll } from "../../web/markdown.js";
import { Player, build } from "./program.mjs";

const skip = build() || false;
const bare = (html) => html.replace(/<[^>]*>/g, "").replace(/&(lt|gt|quot|#39|amp);/g, (_, c) => ({ lt: "<", gt: ">", quot: '"', "#39": "'", amp: "&" })[c]);
const web = (text) => { const textContent = bare(render(text, true)); return saysAll({ textContent }, text) ? textContent : null; };
const words = (blocks) => blocks.flatMap((b) => b.rows?.flat(2) || b.words || []).map(([w]) => w).join("");
const close = (s) => s?.replace(/\s+/g, "") ?? null;

test("a plan has every word and every sign on the iPhone too, or is shown as it came", { skip }, async () => {
  const p = new Player(), plan = (text) => p.do("plan", { text });
  for (const text of ["Remove everything in build/*, keep dist/*", "Move ~/bin:~/.local/bin away", "Delete __init__.py and __main__.py", "Run rm -rf \\* there", "C:\\_old\\*.txt goes", "Delete **/*.js and src/**", "2 * 3 * 4", "make \\\n  install", "a &lt; b"])
    assert.equal(close(words(await plan(text))), close(text));
  assert.deepEqual(await plan("**Step 1:** the **`a.js`** file. ~~Not this~~\nIt's *so*."), [{ kind: "paragraph", depth: 0, quote: false, marker: null, words: [["Step 1:", "b"], [" the ", ""], ["a.js", "bc"], [" file. ", ""], ["Not this", "s"], [" It's *so*.", ""]] }]);
  const laid = await plan("# Clean up\n\n1. One\n2. Two\n\n   More of two.\n   - Inside\n\n> Quoted\n\n```sh\nnpm test\n  --watch\n```\n\n---\n\n| a | b |\n|---|---|\n| 1 | |\n\n- [x] Done");
  assert.deepEqual(laid.map((b) => [b.kind, b.level ?? null, b.depth, b.marker, b.quote]), [
    ["heading", 1, 0, null, false], ["paragraph", null, 1, "1.", false], ["paragraph", null, 1, "2.", false], ["paragraph", null, 1, null, false], ["paragraph", null, 2, "•", false],
    ["paragraph", null, 0, null, true], ["code", null, 0, null, false], ["rule", null, 0, null, false], ["table", null, 0, null, false], ["paragraph", null, 1, "•", false],
  ]);
  assert.deepEqual([laid[6].words, laid[8].rows, words([laid[9]])], [[["npm test\n  --watch", ""]], [[[["a", ""]], [["b", ""]]], [[["1", ""]], []]], "[x] Done"]);
  for (const text of ["See [the notes](https://example.org/x)", "![x](https://example.org/x.png)", "| a |\n|---|\n| x \\| y |", `${"> ".repeat(500)}x`]) assert.equal(await plan(text), null, text);

  // Any mix of these, in the order in which they come.
  let seed = 11;
  const any = (list) => list[(seed = (seed * 48271) % 2147483647) % list.length];
  let laidOut = 0;
  for (let i = 0; i < 3000; i++) {
    const text = Array.from({ length: 2 + (i % 12) }, () => any(["*", "**", "_", "__", "~~", "\\", "/", ".", ",", " ", " ", "a", "b1", "$X", "(", ")", ":", "`", "-", "- ", "> ", "1. ", "# ", "| ", "\n", "\n\n", "```\n"])).join("");
    const here = await plan(text), there = web(text);
    if (here) {
      laidOut++;
      assert.ok(saysAll({ textContent: words(here) }, text), JSON.stringify(text));
    }
    if (there !== null) assert.equal(close(here && words(here)), close(there), JSON.stringify(text));
  }
  assert.ok(laidOut > 2000, `${laidOut} of them are laid out`);
});
