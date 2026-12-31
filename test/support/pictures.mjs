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
// A JPEG says nowhere how large it is: chance could have it say so otherwise, and one that claims to be huge is shown as a file.
export const like = (type, size) => {
  const b = crypto.randomBytes(size);
  b.write(BEGIN[type], "latin1");
  if (type === "image/jpeg" && size > 7) b.writeUInt32BE(0x00020000, 4);
  if (type === "image/png" && size > 24) { b.writeUInt32BE(64, 16); b.writeUInt32BE(48, 20); }
  if (type === "image/gif" && size > 10) { b.writeUInt16LE(64, 6); b.writeUInt16LE(48, 8); }
  return b;
};

// Only the beginnings, as far as they say how large it is. turned: a photo that was taken with the camera on its side.
export function jpegHead(width, height, { turned = false, little = false } = {}) {
  const two = (n) => { const b = Buffer.alloc(2); if (little) b.writeUInt16LE(n); else b.writeUInt16BE(n); return b; }, four = (n) => { const b = Buffer.alloc(4); if (little) b.writeUInt32LE(n); else b.writeUInt32BE(n); return b; };
  const part = (mark, body) => { const n = Buffer.alloc(2); n.writeUInt16BE(body.length + 2); return Buffer.concat([Buffer.from([0xff, mark]), n, body]); };
  const exif = Buffer.concat([Buffer.from("Exif\0\0"), Buffer.from(little ? "II" : "MM"), two(42), four(8), two(2), two(0x010f), two(2), four(1), four(0), two(0x0112), two(3), four(1), two(turned ? 6 : 1), two(0), four(0)]);
  const size = Buffer.alloc(15);
  size[0] = 8;
  size.writeUInt16BE(height, 1);
  size.writeUInt16BE(width, 3);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), part(0xe0, Buffer.from("JFIF\0\x01\x01\0\0\x01\0\x01\0\0", "latin1")), part(0xe1, exif), part(0xc4, Buffer.alloc(30)), Buffer.from([0xff]), part(0xc0, size), Buffer.alloc(200)]);
}
export function webpHead(kind, width, height) {
  const b = Buffer.alloc(64);
  b.write(`RIFF\0\0\0\0WEBP${kind}`, "latin1");
  if (kind === "VP8X") { b.writeUIntLE(width - 1, 24, 3); b.writeUIntLE(height - 1, 27, 3); }
  if (kind === "VP8L") b.writeUInt32LE((width - 1) | ((height - 1) << 14), 21);
  if (kind === "VP8 ") { b.writeUInt16LE(width, 26); b.writeUInt16LE(height, 28); }
  return b;
}
// A film without pictures, whose size stands behind them. It has a track with sound, too.
export function film(width, height, { brand = "isom", turned = false, bytes = 5000 } = {}) {
  const box = (kind, body) => { const n = Buffer.alloc(4); n.writeUInt32BE(body.length + 8); return Buffer.concat([n, Buffer.from(kind, "latin1"), body]); };
  const track = (w, h) => {
    const b = Buffer.alloc(84), one = 0x10000;
    for (const [i, v] of (turned ? [0, one, 0, -one, 0, 0, 0, 0, 0x40000000] : [one, 0, 0, 0, one, 0, 0, 0, 0x40000000]).entries()) b.writeInt32BE(v, 40 + i * 4);
    b.writeUInt32BE(w * one, 76);
    b.writeUInt32BE(h * one, 80);
    return box("trak", box("tkhd", b));
  };
  return Buffer.concat([box("ftyp", Buffer.from(`${brand}\0\0\0\0${brand}`, "latin1")), box("mdat", crypto.randomBytes(bytes)), box("moov", Buffer.concat([track(0, 0), track(width, height)]))]);
}
// Two that play for half a second: 64 by 36 pixels, all in one colour.
export const FILMS = {
  mp4: Buffer.from("AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMVbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAAfQAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAmR0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAAfQAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAEAAAAAkAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAH0AAAAAAABAAAAAAHcbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAoAAAAFABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABh21pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAUdzdGJsAAAAu3N0c2QAAAAAAAAAAQAAAKthdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAEAAJABIAAAASAAAAAAAAAABDExhdmMgbGlieDI2NAAAAAAAAAAAAAAAAAAAAAAAAAAAGP//AAAAMWF2Y0MBQsAK/+EAGGdCwAqmERH+fARAAAADAEAAAAUDxImEYAEABmjIQgOSyAAAABBwYXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAAARQAAAAAAAAABhzdHRzAAAAAAAAAAEAAAAFAAAEAAAAABRzdHNzAAAAAAAAAAEAAAABAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAAFAAAAAQAAAChzdHN6AAAAAAAAAAAAAAAFAAAAHQAAAAoAAAAKAAAACgAAAAoAAAAUc3RjbwAAAAAAAAABAAADRQAAAD11ZHRhAAAANW1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAG1kaXJhcHBsAAAAAAAAAAAAAAAACGlsc3QAAAAIZnJlZQAAAE1tZGF0AAAAGWWIggf4jFBjgACBTHAAEEK+++uuuuuuuvAAAAAGQZocD/GwAAAABkGaKgP8bAAAAAZBmjsDvGwAAAAGQZpJAN8b", "base64"), // H.264, which WebKit plays
  webm: Buffer.from("GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAI4EU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHGTbuMU6uEElTDZ1OsggEiTbuMU6uEHFO7a1OsggIi7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkBNgIRMYXZmV0GETGF2ZkSJiEB/QAAAAAAAFlSua9euAQAAAAAAAE7XgQFzxYgAAAAAAAAAAZyBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhAX14QDgkLCBQLqBJJqBAlWwhFW5gQFV7oEA7AEAAAAAAAACAAASVMNn0HNzzWPAi2PFiAAAAAAAAAABZ8iYRaOHRU5DT0RFUkSHi0xhdmMgbGlidnB4Z8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMC41MDAwMDAwMDAAH0O2dUCl54EAo8CBAACAkAMAnQEqQAAkAABHCIWFiIWEiAICAnWqA/gD+gIHO45eb8WeXAD+xO//zXO5CI3/mu3/7Uqsq2V/+0xAo5aBAGQA0QEAARAQABgAGFgv9AAIjAAAo5aBAMgA0QEAARAQABgAGFgv9AAIjAAAo5aBASwA0QEAARAQABgAGFgv9AAIjAAAo5aBAZAA0QEAARAQABgAGFgv9AAIjAAAHFO7a5G7j7OBALeK94EB8YIBd/CBAw==", "base64"), // VP8, which Chromium plays
};

export const pictureId = () => crypto.randomBytes(15).toString("base64url");
export const small = () => like("image/jpeg", 900).toString("base64url");
