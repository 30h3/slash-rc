// Who may open a room. The operator changes this while the relay runs, by editing one small file:
//
//   {"mode": "invite", "maxRooms": 20, "denyInvites": ["k3f9…"]}
//
//   closed   no new computers. Those that are connected stay until they leave.
//   invite   computers that bring an invite signed by the operator, until it expires
//   open     any computer
//   off      nobody, and everyone who is connected is cut off
//
// A file that is missing or can't be read counts as closed, and so does one with a typing mistake: with "denyInvite" for "denyInvites",
// an invite that was taken back would go on working and nobody would know.
import crypto from "node:crypto";
import fs from "node:fs";

const MODES = ["off", "closed", "invite", "open"];
const PREFIX = "rc1";
const signed = (payload) => Buffer.from(`slash-rc invite v1\0${payload}`);

// What is wrong with the file, or nothing. It names settings and never repeats a value.
function mistake(said) {
  if (typeof said !== "object" || said === null || Array.isArray(said)) return "it isn't one object in braces";
  const { mode, maxRooms = 0, denyInvites = [], ...rest } = said;
  if (Object.keys(rest).length) return "it has a setting that doesn't exist; there are mode, maxRooms and denyInvites";
  if (mode !== undefined && !MODES.includes(mode)) return `mode isn't one of ${MODES.join(", ")}`;
  if (!Number.isSafeInteger(maxRooms) || maxRooms < 0) return "maxRooms isn't a whole number";
  if (!Array.isArray(denyInvites) || !denyInvites.every((x) => typeof x === "string")) return "denyInvites isn't a list of ids in quotes";
  return null;
}

// Whose invites are good. Three at most: an account service's key, the operator's own, and one more while a new key takes an old one's place.
export function publicKeys(text) {
  const keys = text.split(",").map((one) => publicKey(one.trim()));
  return keys.length <= 3 && keys.every(Boolean) ? keys : null;
}

export function publicKey(text) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(text)) return null;
  return crypto.createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: text }, format: "jwk" });
}

// An invite says who gave it (its signature), until when it is good and how many computers may use it at once. The relay keeps no
// list: an invite is taken back by putting its id in denyInvites.
export function signInvite(privateKey, { id = crypto.randomBytes(9).toString("base64url"), expires, rooms = 1 }) {
  const payload = Buffer.from(JSON.stringify({ i: id, x: Math.floor(expires / 1000), r: rooms })).toString("base64url");
  return { id, invite: `${PREFIX}.${payload}.${crypto.sign(null, signed(payload), privateKey).toString("base64url")}` };
}

// `keys` is one public key or several; any of them will do.
export function readInvite(text, keys, now = Date.now()) {
  const [prefix, payload, sig, more] = typeof text === "string" && text.length <= 400 ? text.split(".") : [];
  if (!keys || prefix !== PREFIX || !payload || !sig || more !== undefined) return null;
  if (![keys].flat().some((key) => crypto.verify(null, signed(payload), key, Buffer.from(sig, "base64url")))) return null;
  let d;
  try { d = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); } catch { return null; }
  if (typeof d?.i !== "string" || !d.i || d.i.length > 40 || !Number.isSafeInteger(d.x) || !Number.isSafeInteger(d.r) || d.r < 1) return null;
  return { id: d.i, expires: d.x * 1000, rooms: d.r, good: d.x * 1000 > now };
}

export class Admission {
  constructor({ file, inviteKey, log = () => {}, everyMs = 2000 }) {
    Object.assign(this, { file, log, keys: inviteKey ? publicKeys(inviteKey) : null, text: null });
    if (inviteKey && !this.keys) throw new Error("INVITE_PUBLIC_KEY has to be one to three keys of 43 base64url characters, as the invite tool prints them, with commas between them");
    this.set({});
    this.onChange = () => {};
    this.read();
    // Read again and again rather than watched: a Kubernetes ConfigMap changes behind a symlink.
    this.timer = setInterval(() => this.read(), everyMs);
    this.timer.unref();
  }

  set({ mode = "closed", maxRooms = 0, denyInvites = [] }) {
    Object.assign(this, { mode, maxRooms, denied: new Set(denyInvites) });
  }

  read() {
    let text = "";
    try { text = this.file ? fs.readFileSync(this.file, "utf8") : ""; } catch { /* missing: closed */ }
    if (text === this.text) return;
    this.text = text;
    let said = {}, wrong = null;
    if (text) try { said = JSON.parse(text); wrong = mistake(said); } catch { wrong = "it isn't JSON"; }
    if (wrong) { said = {}; this.log(`admission file: ${wrong}. The relay is closed until it's right`); }
    this.set(said);
    this.log("admission", { mode: this.mode, maxRooms: this.maxRooms, denied: this.denied.size });
    this.onChange();
  }

  // For a computer that wants a room: { ok, invite, until }, or { ok: false } with `full` when there is no room for anybody and `taken`
  // when its invite is in use on as many computers as it is good for. `used(id)` counts the rooms an invite has open.
  check(invite, rooms, used) {
    if (this.mode === "off" || this.mode === "closed") return { ok: false };
    let i = null;
    if (this.mode === "invite") {
      i = readInvite(invite, this.keys);
      if (!i?.good || this.denied.has(i.id)) return { ok: false };
      if (used(i.id) >= i.rooms) return { ok: false, taken: true };
    }
    if (rooms >= this.maxRooms) return { ok: false, full: true };
    return { ok: true, invite: i?.id || null, until: i?.expires || 0 };
  }

  close() {
    clearInterval(this.timer);
  }
}
