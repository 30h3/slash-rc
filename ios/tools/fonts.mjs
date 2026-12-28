// The website's two fonts (site/brand, WOFF) as the files that iOS reads: the same tables, unpacked. The iPhone app carries what this
// writes, and ios/test/app.test.mjs checks that it is still the same.   node ios/tools/fonts.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const FONTS = { "panel-reference-regular.woff": "PanelReference-Regular.ttf", "panel-reference-bold.woff": "PanelReference-Bold.ttf" };
export const OUT = path.join(ROOT, "ios", "App", "Fonts");

const sum = (b) => { let s = 0; for (let i = 0; i < b.length; i += 4) s = (s + b.readUInt32BE(i)) >>> 0; return s; };

export function unpack(file) {
  const woff = fs.readFileSync(path.join(ROOT, "site", "brand", file)), n = woff.readUInt16BE(12);
  const tables = Array.from({ length: n }, (_, i) => {
    const [tag, at, packed, size] = [0, 4, 8, 12].map((o) => woff.readUInt32BE(44 + i * 20 + o)), raw = woff.subarray(at, at + packed);
    const data = Buffer.alloc((size + 3) & ~3); // each begins at a multiple of four
    (packed < size ? zlib.inflateSync(raw) : raw).copy(data);
    return { tag, size, data };
  }).sort((a, b) => a.tag - b.tag);
  const head = tables.find((t) => t.tag === 0x68656164).data, log = Math.floor(Math.log2(n)), dir = Buffer.alloc(12 + n * 16);
  head.writeUInt32BE(0, 8);
  woff.copy(dir, 0, 4, 8); // what kind of outlines it has
  [n, 16 << log, log, n * 16 - (16 << log)].forEach((v, i) => dir.writeUInt16BE(v, 4 + i * 2));
  let at = dir.length;
  tables.forEach((t, i) => {
    [t.tag, sum(t.data), at, t.size].forEach((v, k) => dir.writeUInt32BE(v, 12 + i * 16 + k * 4));
    at += t.data.length;
  });
  head.writeUInt32BE((0xb1b0afba - sum(Buffer.concat([dir, ...tables.map((t) => t.data)]))) >>> 0, 8);
  return Buffer.concat([dir, ...tables.map((t) => t.data)]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [from, to] of Object.entries(FONTS)) fs.writeFileSync(path.join(OUT, to), unpack(from));
  fs.copyFileSync(path.join(ROOT, "web", "fonts", "FONT-LICENSES.txt"), path.join(OUT, "FONT-LICENSES.txt"));
}
