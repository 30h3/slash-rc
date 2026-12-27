// The Noise handshakes of slash-rc Cloud, over audited primitives (vendor/noble-cloud.js). It has only what the protocol
// uses: the XX and KK patterns with pre-shared keys, X25519, ChaCha20-Poly1305 and SHA-256, as in revision 34 of the
// specification (https://noiseprotocol.org/noise.html). test/noise.test.mjs checks it against published test vectors.
//
// The phone's browser and the daemon run this same file.
import { chacha20poly1305, hmac, sha256, x25519 } from "./vendor/noble-cloud.js";

const PATTERNS = {
  XX: { known: false, messages: [["e"], ["e", "ee", "s", "es"], ["s", "se"]] },
  KK: { known: true, messages: [["e", "es", "ss"], ["e", "ee", "se"]] }, // both sides know the other's static key
};
const KEY = 32, TAG = 16;
const NONE = new Uint8Array(0);

const utf8 = new TextEncoder();
export const bytes = (v) => (typeof v === "string" ? utf8.encode(v) : v);
export function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export function keyPair(secret = crypto.getRandomValues(new Uint8Array(KEY))) {
  return { secret, public: x25519.getPublicKey(secret) };
}

function derive(ck, input, n) {
  const t = hmac(sha256, ck, input);
  const out = [];
  for (let i = 1, last = NONE; i <= n; i++) out.push((last = hmac(sha256, t, concat(last, new Uint8Array([i])))));
  return out;
}

// One direction's key and counter. The counter never repeats under a key: every connection has new keys, and one ends
// long before 2^32 frames.
export class Cipher {
  constructor(key = null) {
    this.key = key;
    this.n = 0;
  }
  nonce() {
    if (this.n >= 2 ** 32) throw new Error("this connection has gone on too long");
    const nonce = new Uint8Array(12);
    new DataView(nonce.buffer).setUint32(4, this.n, true);
    return nonce;
  }
  seal(ad, data) {
    if (!this.key) return data;
    const out = chacha20poly1305(this.key, this.nonce(), ad).encrypt(data);
    this.n++;
    return out;
  }
  // Throws unless the data is exactly what the other side sealed, in that place in the order.
  open(ad, data) {
    if (!this.key) return data;
    const out = chacha20poly1305(this.key, this.nonce(), ad).decrypt(data);
    this.n++;
    return out;
  }
}

// name: "XXpsk0", "KKpsk0"… s: this side's static key pair. rs: the other side's public one, when the pattern has it known.
// Call write() and read() in turn; once `done`, `tx`, `rx` and `hash` are the connection's keys and its fingerprint.
export class Handshake {
  constructor(name, { initiator, prologue = NONE, s, rs = null, psks = [], e = null }) {
    const [, base, mods] = /^([A-Z]{2})((?:psk\d(?:\+psk\d)*)?)$/.exec(name) || [];
    const pattern = PATTERNS[base];
    if (!pattern) throw new Error("unknown handshake");
    Object.assign(this, { initiator, s, rs, e: null, re: null, fixed: e, psks: [...psks], step: 0, done: false });
    this.messages = pattern.messages.map((m) => [...m]);
    this.hasPsk = !!mods;
    for (const p of mods ? mods.split("+").map((x) => Number(x.slice(3))) : []) p === 0 ? this.messages[0].unshift("psk") : this.messages[p - 1].push("psk");
    const label = bytes(`Noise_${name}_25519_ChaChaPoly_SHA256`);
    this.hash = label.length <= 32 ? concat(label, new Uint8Array(32 - label.length)) : sha256(label);
    this.ck = this.hash;
    this.cipher = new Cipher();
    this.mix(prologue);
    if (pattern.known) for (const key of initiator ? [s.public, rs] : [rs, s.public]) this.mix(key);
  }

  mix(data) {
    this.hash = sha256(concat(this.hash, data));
  }
  mixKey(input) {
    const [ck, key] = derive(this.ck, input, 2);
    this.ck = ck;
    this.cipher = new Cipher(key);
  }
  mixPsk() {
    const psk = this.psks.shift();
    if (psk?.length !== KEY) throw new Error("no pre-shared key");
    const [ck, h, key] = derive(this.ck, psk, 3);
    this.ck = ck;
    this.mix(h);
    this.cipher = new Cipher(key);
  }
  seal(data) {
    const out = this.cipher.seal(this.hash, data);
    this.mix(out);
    return out;
  }
  open(data) {
    const out = this.cipher.open(this.hash, data);
    this.mix(data);
    return out;
  }
  // getSharedSecret throws when the other side's key is one that would make the result predictable.
  dh(token) {
    const [mine, theirs] = this.initiator ? token : [token[1], token[0]];
    this.mixKey(x25519.getSharedSecret((mine === "e" ? this.e : this.s).secret, theirs === "e" ? this.re : this.rs));
  }

  turn(writing) {
    if (this.done || writing !== (this.initiator === (this.step % 2 === 0))) throw new Error("out of turn");
    return this.messages[this.step++];
  }
  finish() {
    if (this.step < this.messages.length) return;
    const [a, b] = derive(this.ck, NONE, 2);
    this.tx = new Cipher(this.initiator ? a : b);
    this.rx = new Cipher(this.initiator ? b : a);
    this.done = true;
    this.ck = this.cipher = this.e = this.psks = null;
  }

  write(payload = NONE) {
    const out = [];
    for (const token of this.turn(true)) {
      if (token === "psk") this.mixPsk();
      else if (token === "s") out.push(this.seal(this.s.public));
      else if (token === "e") {
        this.e = this.fixed || keyPair();
        out.push(this.e.public);
        this.mix(this.e.public);
        if (this.hasPsk) this.mixKey(this.e.public);
      } else this.dh(token);
    }
    out.push(this.seal(payload));
    this.finish();
    return concat(...out);
  }

  read(message) {
    let at = 0;
    const take = (n) => {
      if (message.length < at + n) throw new Error("the handshake was cut short");
      return message.slice(at, (at += n));
    };
    for (const token of this.turn(false)) {
      if (token === "psk") this.mixPsk();
      else if (token === "s") this.rs = this.open(take(KEY + (this.cipher.key ? TAG : 0)));
      else if (token === "e") {
        this.re = take(KEY);
        this.mix(this.re);
        if (this.hasPsk) this.mixKey(this.re);
      } else this.dh(token);
    }
    const payload = this.open(message.slice(at));
    this.finish();
    return payload;
  }
}
