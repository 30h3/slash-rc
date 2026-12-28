// Pictures for tests: a real PNG of any size, and bytes that only begin like a picture.
import crypto from "node:crypto";
import zlib from "node:zlib";

function crc(bytes) {
  let c = ~0;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]), length = Buffer.alloc(4), sum = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc(body));
  return Buffer.concat([length, body, sum]);
}

// at(x, y): the colour there, [r, g, b]. text: what is written into the file beside the picture, as cameras do.
export function png(width, height, { at = (x, y) => [(x * 7) & 255, (y * 5) & 255, 120], text = "" } = {}) {
  const head = Buffer.alloc(13), rows = Buffer.alloc((width * 3 + 1) * height);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  for (let y = 0, i = 0; y < height; y++) {
    rows[i++] = 0;
    for (let x = 0; x < width; x++) for (const v of at(x, y)) rows[i++] = v;
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), ...(text ? [chunk("tEXt", Buffer.from(`Comment\0${text}`))] : []), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

const BEGIN = { "image/jpeg": "\xff\xd8\xff\xe0", "image/png": "\x89PNG\r\n\x1a\n", "image/gif": "GIF89a", "image/webp": "RIFF\0\0\0\0WEBP" };
export const like = (type, size) => { const b = crypto.randomBytes(size); b.write(BEGIN[type], "latin1"); return b; };

export const pictureId = () => crypto.randomBytes(15).toString("base64url");
export const small = () => like("image/jpeg", 900).toString("base64url");
