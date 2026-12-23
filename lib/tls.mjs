// A certificate authority of this machine's own, and the server certificate it signs.
//
// The phone trusts the CA once (a profile on iOS, a CA certificate on Android);
// after that the app is plain HTTPS with no warnings. The CA key never leaves
// this machine. The server certificate names every address and name the phone
// may use (the LAN, the VPN, .local) and is renewed when they change.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { allAddresses, hostNames } from "./net.mjs";
import { P, ensureHome, readJSON, writeJSON } from "./paths.mjs";

const CA_KEY = path.join(P.ca, "ca.key");
const CA_CRT = path.join(P.ca, "ca.crt");
const KEY = path.join(P.tls, "server.key");
const CRT = path.join(P.tls, "server.crt");
const SANS = path.join(P.tls, "sans.json");

function openssl(args, opts = {}) {
  return execFileSync(process.env.SLASH_RC_OPENSSL || "openssl", args, { stdio: ["ignore", "pipe", "pipe"], ...opts });
}

function makeCA() {
  const host = hostNames()[1] || "this computer";
  openssl([
    "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes",
    "-keyout", CA_KEY, "-out", CA_CRT, "-days", "3650", "-sha256",
    "-subj", `/O=slash-rc/CN=slash-rc CA on ${host.replace(/[/=]/g, "-")}`,
    "-addext", "basicConstraints=critical,CA:TRUE,pathlen:0",
    "-addext", "keyUsage=critical,keyCertSign,cRLSign",
    "-addext", "subjectKeyIdentifier=hash",
  ]);
  fs.chmodSync(CA_KEY, 0o600);
}

function wantedSans(extraNames = []) {
  const dns = hostNames(extraNames).sort();
  const ip = [...new Set(["127.0.0.1", "::1", ...allAddresses()])].sort();
  return { dns, ip };
}

function covers(have, want) {
  return want.dns.every((d) => have.dns?.includes(d)) && want.ip.every((i) => have.ip?.includes(i));
}

function expiresSoon(file, days = 30) {
  try {
    const cert = new crypto.X509Certificate(fs.readFileSync(file));
    return new Date(cert.validTo).getTime() - Date.now() < days * 864e5;
  } catch {
    return true;
  }
}

function makeServer(sans) {
  const ext = path.join(P.tls, "server.ext");
  const csr = path.join(P.tls, "server.csr");
  const alt = [...sans.dns.map((d) => `DNS:${d}`), ...sans.ip.map((i) => `IP:${i}`)].join(",");
  fs.writeFileSync(ext, [
    "basicConstraints=critical,CA:FALSE",
    "keyUsage=critical,digitalSignature,keyEncipherment",
    "extendedKeyUsage=serverAuth",
    `subjectAltName=${alt}`,
    "subjectKeyIdentifier=hash",
    "authorityKeyIdentifier=keyid",
    "",
  ].join("\n"));
  openssl(["req", "-new", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", KEY, "-out", csr, "-subj", "/O=slash-rc/CN=slash-rc"]);
  fs.chmodSync(KEY, 0o600);
  // 397 days: Apple refuses longer-lived server certificates.
  openssl(["x509", "-req", "-in", csr, "-CA", CA_CRT, "-CAkey", CA_KEY, "-CAcreateserial", "-out", CRT, "-days", "397", "-sha256", "-extfile", ext]);
  fs.rmSync(csr, { force: true });
  fs.rmSync(ext, { force: true });
  writeJSON(SANS, sans);
}

// Makes whatever is missing or stale and returns what the HTTPS server needs.
export function ensureTls(extraNames = []) {
  ensureHome();
  if (!fs.existsSync(CA_KEY) || !fs.existsSync(CA_CRT) || expiresSoon(CA_CRT, 60)) makeCA();
  const sans = wantedSans(extraNames);
  if (!fs.existsSync(KEY) || !fs.existsSync(CRT) || expiresSoon(CRT) || !covers(readJSON(SANS, {}), sans)) makeServer(sans);
  return { key: fs.readFileSync(KEY), cert: fs.readFileSync(CRT), ca: fs.readFileSync(CA_CRT) };
}

export function caPem() {
  return fs.readFileSync(CA_CRT, "utf8");
}

export function caFingerprint() {
  return new crypto.X509Certificate(fs.readFileSync(CA_CRT)).fingerprint256;
}

function caDer() {
  const pem = caPem();
  return Buffer.from(pem.replace(/-----[^-]+-----|\s+/g, ""), "base64");
}

// An iOS configuration profile that holds only the CA's public certificate.
export function mobileconfig() {
  const der = caDer().toString("base64").replace(/.{1,64}/g, "$&\n");
  const uuid = () => crypto.randomUUID().toUpperCase();
  const name = new crypto.X509Certificate(caDer()).subject.split("\n").find((l) => l.startsWith("CN="))?.slice(3) || "slash-rc CA";
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadCertificateFileName</key><string>slash-rc-ca.cer</string>
      <key>PayloadContent</key>
      <data>
${der}      </data>
      <key>PayloadDisplayName</key><string>${name}</string>
      <key>PayloadIdentifier</key><string>com.github.30h3.slash-rc.ca.${uuid()}</string>
      <key>PayloadType</key><string>com.apple.security.root</string>
      <key>PayloadUUID</key><string>${uuid()}</string>
      <key>PayloadVersion</key><integer>1</integer>
    </dict>
  </array>
  <key>PayloadDescription</key><string>Lets this phone trust slash-rc on your computer. It holds only a public certificate.</string>
  <key>PayloadDisplayName</key><string>slash-rc</string>
  <key>PayloadIdentifier</key><string>com.github.30h3.slash-rc.profile.${uuid()}</string>
  <key>PayloadRemovalDisallowed</key><false/>
  <key>PayloadType</key><string>Configuration</string>
  <key>PayloadUUID</key><string>${uuid()}</string>
  <key>PayloadVersion</key><integer>1</integer>
</dict>
</plist>
`;
}
