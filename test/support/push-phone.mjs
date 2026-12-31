// What the app does on a phone, written a second time with Node's own crypto: an address for one computer, sealed for the push service.
import crypto from "node:crypto";

const P256 = "prime256v1", sha = (b) => crypto.createHash("sha256").update(b).digest();

// kind: 1, or 2 for a computer where this phone is a guest. service: "1.…", as the app is built with it. computer: the key that this computer signs with, as it says itself.
export function address({ origin, service, computer, token, development = false, now = Date.now(), mark = crypto.randomBytes(8), own = crypto.randomBytes(32), kind = 1 }) {
  const [id, key] = service.split("."), theirs = Buffer.from(key, "base64url"), ours = crypto.createECDH(P256);
  ours.setPrivateKey(own);
  const point = ours.getPublicKey(), day = Math.floor((now - Date.UTC(2026, 0, 1)) / 86400e3);
  const bits = Buffer.from(crypto.hkdfSync("sha256", ours.computeSecret(theirs), Buffer.concat([point, theirs]), `slash-rc push ${kind}`, 44));
  const c = crypto.createCipheriv("aes-256-gcm", bits.subarray(0, 32), bits.subarray(32));
  const said = Buffer.concat([Buffer.of(development ? 1 : 0, day >> 8, day & 255), sha(Buffer.from(computer, "base64url")).subarray(0, 16), mark, token]);
  return `${origin}/${kind}/${Buffer.concat([Buffer.of(Number(id)), point, c.update(said), c.final(), c.getAuthTag()]).toString("base64url")}`;
}
