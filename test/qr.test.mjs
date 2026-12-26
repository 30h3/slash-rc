import "./support/home.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { encode, toSvg, toTerminal } from "../lib/qr.mjs";

// The encoder is checked against a real decoder in the README's notes (CoreImage on macOS decoded 52 of 52 codes,
// versions 1 to 27, all four levels). These checks guard its structure.
test("picks the smallest version that fits", () => {
  assert.equal(encode("hello", { ecl: "M" }).version, 1);
  assert.equal(encode("x".repeat(14), { ecl: "M" }).version, 1);
  assert.equal(encode("x".repeat(15), { ecl: "M" }).version, 2);
  const url = `http://192.168.1.20:9480/#p=${"A".repeat(12)}.${"B".repeat(43)}`;
  const q = encode(url, { ecl: "M" });
  assert.equal(q.size, q.version * 4 + 17);
});

test("finder patterns sit in three corners", () => {
  const { modules: m, size } = encode("finder check");
  for (const [x, y] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
    assert.ok(m[y][x] && m[y + 6][x + 6] && !m[y + 1][x + 1] && m[y + 3][x + 3], `finder at ${x},${y}`);
  }
});

test("draws as SVG and as terminal text", () => {
  const q = encode("draw me");
  assert.match(toSvg(q), /^<svg [^>]*viewBox="0 0 29 29"/);
  const t = toTerminal(q).split("\n");
  assert.equal(t.length, Math.ceil((q.size + 4) / 2));
});
