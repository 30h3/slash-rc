// What a file is by its first bytes, whatever its name says, and how large a picture or a film is as one sees it.
import path from "node:path";

const BY_ENDING = {
  __proto__: null, // or a file could end in ".constructor"
  txt: "text/plain", log: "text/plain", md: "text/markdown", markdown: "text/markdown", csv: "text/csv", tsv: "text/tab-separated-values",
  html: "text/html", htm: "text/html", css: "text/css", js: "text/javascript", mjs: "text/javascript", json: "application/json", xml: "application/xml",
  yaml: "application/yaml", yml: "application/yaml", svg: "image/svg+xml", zip: "application/zip", gz: "application/gzip", mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
// Programs, and what belongs to them.
for (const x of "bash c cc cfg conf cpp cs diff fish go h hpp ini java jsx kt lua patch php pl py r rb rs rst scss sh sql swift tex toml ts tsx vue zsh".split(" ")) BY_ENDING[x] = "text/plain";
export const OTHER = "application/octet-stream";

// The pictures and films that a phone can show. Nothing else is ever called one of these, so a phone can go by that.
export const isPicture = (type) => /^image\/(jpeg|png|webp|gif)$/.test(type);
export const isFilm = (type) => /^video\/(mp4|quicktime|webm)$/.test(type);

// "" for what it doesn't know.
export function kindOf(b) {
  const head = b.toString("latin1", 0, 64);
  if (head.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (head.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (/^GIF8[79]a/.test(head)) return "image/gif";
  if (/^RIFF[\s\S]{4}WEBP/.test(head)) return "image/webp";
  if (head.startsWith("%PDF-")) return "application/pdf";
  if (head.startsWith("\x1a\x45\xdf\xa3")) return /\x42\x82.webm/s.test(head) ? "video/webm" : "";
  const brand = /^[\s\S]{4}ftyp([\s\S]{4})/.exec(head)?.[1]; // the same box begins pictures and sounds as well
  if (brand) return brand === "qt  " ? "video/quicktime" : /^(isom|iso[2-9]|mp4[12]|avc1|dash|M4V |M4VH|M4VP|MSNV|f4v )$/.test(brand) ? "video/mp4" : "";
  return "";
}

// The first bytes decide. Where they say nothing, the ending of the name does, but only for what isn't a picture or a film.
export const typeOf = (name, head) => kindOf(head) || BY_ENDING[path.extname(name).slice(1).toLowerCase()] || OTHER;

const HEADS = { "image/png": 64, "image/gif": 64, "image/webp": 64, "image/jpeg": 256 * 1024 };
// How many of its first bytes shapeOf needs.
export const headOf = (type) => HEADS[type] || 0;

// { w, h } of a picture, or null.
export function shapeOf(type, b) {
  try {
    const [w, h] = READ[type](b);
    return w > 0 && h > 0 ? { w, h } : null;
  } catch {
    return null; // too short, or not what it says
  }
}

const READ = {
  "image/png": (b) => [b.readUInt32BE(16), b.readUInt32BE(20)],
  "image/gif": (b) => [b.readUInt16LE(6), b.readUInt16LE(8)],
  "image/webp": (b) => {
    const kind = b.toString("latin1", 12, 16);
    if (kind === "VP8X") return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
    if (kind === "VP8L") return [1 + (b.readUInt32LE(21) & 0x3fff), 1 + ((b.readUInt32LE(21) >>> 14) & 0x3fff)];
    return kind === "VP8 " ? [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff] : [];
  },
  "image/jpeg": (b) => {
    let turned = false;
    for (let at = 2; ; at += 2 + b.readUInt16BE(at + 2)) {
      while (b[at + 1] === 0xff) at++; // filled up
      const mark = b[at + 1];
      if (b[at] !== 0xff) return [];
      if (mark === 0xe1 && b.toString("latin1", at + 4, at + 10) === "Exif\0\0") turned ||= onItsSide(b.subarray(at + 10, at + 2 + b.readUInt16BE(at + 2)));
      if (mark < 0xc0 || mark > 0xcf || mark === 0xc4 || mark === 0xc8 || mark === 0xcc) continue;
      const [h, w] = [b.readUInt16BE(at + 5), b.readUInt16BE(at + 7)];
      return turned ? [h, w] : [w, h];
    }
  },
};

// Whether a photo says that it was taken with the camera on its side.
function onItsSide(b) {
  const little = b.toString("latin1", 0, 2) === "II", two = (at) => (little ? b.readUInt16LE(at) : b.readUInt16BE(at)), four = (at) => (little ? b.readUInt32LE(at) : b.readUInt32BE(at));
  const from = four(4);
  for (let i = 0; i < two(from); i++) if (two(from + 2 + i * 12) === 0x0112) return two(from + 2 + i * 12 + 8) >= 5;
  return false;
}

// The same for an MP4 or a QuickTime film, where that stands behind its pictures as often as before them. read(at, n): so many bytes of it.
export async function filmShape(size, read) {
  try {
    for (let at = 0, n = 0; at + 8 <= size && n < 64; n++) {
      const head = await read(at, 16), kind = head.toString("latin1", 4, 8);
      const length = head.readUInt32BE(0) === 1 ? Number(head.readBigUInt64BE(8)) : head.readUInt32BE(0) || size - at;
      if (kind === "moov") return length <= 16 * 1024 * 1024 ? trackIn(await read(at, length)) : null;
      if (length < 8) return null;
      at += length;
    }
  } catch { /* not what it says */ }
  return null;
}

// The largest track is the one with the pictures; one with sound has no size.
function trackIn(b) {
  let best = null;
  for (let at = b.indexOf("tkhd"); at > 0; at = b.indexOf("tkhd", at + 4)) {
    const m = at + 4 + (b[at + 4] === 1 ? 52 : 40); // how it is turned, and then its size, both with 16 bits behind the point
    const [a, bb] = [b.readInt32BE(m), b.readInt32BE(m + 4)], [w, h] = [b.readUInt32BE(m + 36) >>> 16, b.readUInt32BE(m + 40) >>> 16];
    if (w * h > (best ? best.w * best.h : 0)) best = a === 0 && bb !== 0 ? { w: h, h: w } : { w, h };
  }
  return best;
}
