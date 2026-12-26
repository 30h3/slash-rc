// The encrypted channel between one phone and its computer, inside the frames a relay forwards. docs/cloud/protocol.md
// describes it. The phone's browser and the daemon run this same file.
//
// Every connection starts with a handshake that proves both ends and gives it keys of its own. After that each frame opens
// once, in order, in its own direction; anything else ends the connection.
import { bytes, concat, Handshake } from "./noise.js";

const VERSION = 1;
export const PAIRING = 1, SESSION = 2;
const KINDS = { [PAIRING]: { name: "pair", pattern: "XXpsk0" }, [SESSION]: { name: "session", pattern: "KKpsk0" } };

const PIECE = 60000; // bytes of a message in one frame
const HEAD = 3; // flags (1) and padding length (2) before them
const LAST = 1; // flag: the message ends with this frame
const NONE = new Uint8Array(0);
export const TO_PHONE = 8 * 1024 * 1024; // the longest message each way: a snapshot can hold several long prompts
export const TO_COMPUTER = 256 * 1024;

const decoder = new TextDecoder("utf-8", { fatal: true });

// Sizes on the wire say little: at least 256 bytes, and above that rounded up by the Padmé rule, which adds 12% at most.
export function padded(n) {
  if (n <= 256) return 256;
  const e = Math.floor(Math.log2(n)), low = 2 ** (e - Math.floor(Math.log2(e)) - 1);
  return Math.ceil(n / low) * low;
}

// Both ends have to agree on all of this before either can read the other.
const prologue = (kind, { relay, room, device = "" }) => bytes(["slash-rc e2e v1", KINDS[kind].name, relay, room, device].join("\0"));

const parse = (data) => {
  const v = JSON.parse(decoder.decode(data));
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("not a message");
  return v;
};

export class Channel {
  constructor({ tx, rx, hash }, { most }) {
    Object.assign(this, { tx, rx, hash, most, parts: [], size: 0 });
  }

  // The frames that carry one message.
  pack(message) {
    const data = bytes(JSON.stringify(message)), out = [];
    for (let at = 0; !out.length || at < data.length; at += PIECE) {
      const piece = data.subarray(at, at + PIECE);
      const plain = new Uint8Array(padded(HEAD + piece.length));
      const pad = plain.length - HEAD - piece.length;
      plain.set([at + PIECE >= data.length ? LAST : 0, pad >> 8, pad & 255]);
      plain.set(piece, HEAD);
      out.push(this.tx.seal(NONE, plain));
    }
    return out;
  }

  // Takes one frame and returns the message it completes, if it does. Throws when anything about it is wrong.
  take(frame) {
    const plain = this.rx.open(NONE, frame);
    const pad = (plain[1] << 8) | plain[2], end = plain.length - pad;
    if (plain.length < HEAD || plain[0] > LAST || end < HEAD) throw new Error("a malformed frame");
    const piece = plain.subarray(HEAD, end);
    this.size += piece.length;
    if (this.size > this.most) throw new Error("a message too long");
    if (plain[0] !== LAST) {
      // Only the last piece may be short, so a message can't be made of countless empty frames.
      if (piece.length !== PIECE) throw new Error("a malformed frame");
      this.parts.push(piece);
      return undefined;
    }
    const data = this.parts.length ? concat(...this.parts, piece) : piece;
    this.parts = [];
    this.size = 0;
    return parse(data);
  }
}

// The phone's end. `about` is what the computer said in the handshake, `key` the static key it proved to hold, and `hello`
// what the phone says about itself when pairing.
export async function dial(line, kind, who, { s, rs, psk, hello }) {
  const hs = new Handshake(KINDS[kind].pattern, { initiator: true, prologue: prologue(kind, who), s, rs, psks: [psk] });
  line.send(concat(new Uint8Array([VERSION, kind]), hs.write()));
  const said = hs.read(await line.next());
  if (kind === PAIRING) line.send(hs.write(bytes(JSON.stringify(hello))));
  return { channel: new Channel(hs, { most: TO_PHONE }), about: said.length ? parse(said) : null, key: hs.rs };
}

// The computer's end, the other way round.
export async function answer(line, kind, who, { s, rs, psk, hello }) {
  const first = await line.next();
  if (first[0] !== VERSION || first[1] !== kind) throw new Error("another version or purpose");
  const hs = new Handshake(KINDS[kind].pattern, { initiator: false, prologue: prologue(kind, who), s, rs, psks: [psk] });
  hs.read(first.subarray(2));
  line.send(hs.write(kind === PAIRING ? bytes(JSON.stringify(hello)) : undefined));
  const said = kind === PAIRING ? hs.read(await line.next()) : NONE;
  return { channel: new Channel(hs, { most: TO_COMPUTER }), about: said.length ? parse(said) : null, key: hs.rs };
}
