import "./support/home.mjs";
import assert from "node:assert/strict";
import os from "node:os";
import test from "node:test";
import { allowed, hostNames, inCidr, isPrivate, mayPair, normalizeIp, placeOf, preferredHost } from "../lib/net.mjs";

test("private and VPN ranges are allowed, public ones are not", () => {
  for (const ip of ["192.168.1.20", "10.1.2.3", "172.20.0.5", "127.0.0.1", "100.101.102.103", "::1", "fd7a:115c:a1e0::1", "fe80::1%en0", "::ffff:192.168.1.9"]) assert.ok(isPrivate(ip), ip);
  for (const ip of ["8.8.8.8", "172.32.0.1", "100.128.0.1", "2001:4860:4860::8888", "::ffff:1.1.1.1", "", "nonsense"]) assert.ok(!isPrivate(ip), ip);
});

test("CIDR matching", () => {
  assert.ok(inCidr("192.168.1.20", "192.168.1.0/24"));
  assert.ok(!inCidr("192.168.2.1", "192.168.1.0/24"));
  assert.ok(inCidr("10.9.9.9", "10.0.0.0/8"));
  assert.ok(inCidr("2001:db8::5", "2001:db8::/32"));
  assert.ok(!inCidr("2001:db9::5", "2001:db8::/32"));
  assert.ok(!inCidr("192.168.1.1", "2001:db8::/32"));
  assert.ok(inCidr("1.2.3.4", "0.0.0.0/0"));
});

test("extra allowed ranges", () => {
  assert.ok(!allowed("203.0.113.9"));
  assert.ok(allowed("203.0.113.9", ["203.0.113.0/24"]));
});

test("IPv4-mapped addresses are normalised", () => {
  assert.equal(normalizeIp("::ffff:192.168.1.2"), "192.168.1.2");
  assert.equal(normalizeIp("fe80::1%en0"), "fe80::1");
});

test("a phone at home is told apart from this computer itself, and from anywhere else", (t) => {
  const at = (address, netmask) => [{ address, netmask, family: address.includes(":") ? "IPv6" : "IPv4", internal: address === "127.0.0.1" }];
  t.mock.method(os, "networkInterfaces", () => ({ lo0: at("127.0.0.1", "255.0.0.0"), en0: [...at("192.168.7.20", "255.255.255.0"), ...at("fe80::1%en0", "ffff:ffff:ffff:ffff::")], utun4: at("100.101.102.103", "255.255.255.255") }));
  const phone = "192.168.7.31", vpn = "100.64.9.9", mine = ["192.168.7.20", "127.0.0.1", "127.0.0.9", "100.101.102.103", "fe80::1"];
  const places = (pairFrom, ips) => ips.map((ip) => placeOf(ip, pairFrom));
  assert.deepEqual(places([], [phone, vpn, "10.1.2.3", "192.168.8.31"]), ["home", "", "", ""]);
  assert.deepEqual(places(undefined, mine), mine.map(() => "here"));
  // A setting that takes in a VPN makes that a home, but never this computer, unless it names exactly that.
  assert.deepEqual(places(["100.64.0.0/10"], [phone, vpn, "100.101.102.103"]), ["", "home", "here"]);
  for (const all of ["0.0.0.0/0", "192.168.7.0/24", "192.168.0.0/16"]) assert.deepEqual(places([all], [phone, ...mine]), ["home", ...mine.map(() => "here")], all);
  assert.deepEqual(places(["192.168.7.20"], ["192.168.7.20", "127.0.0.1", phone]), ["home", "here", ""]);
  assert.deepEqual(places(["192.168.7.20/32", "127.0.0.0/8"], ["192.168.7.20", "127.0.0.1", phone]), ["home", "home", ""]);
  // Pairing is as it was: also from here, by its address on the network.
  assert.deepEqual([phone, "192.168.7.20", "127.0.0.1", vpn].map((ip) => mayPair(ip)), [true, true, false, false]);
});

test("phones get the same address and name from a program with a short PATH", (t) => {
  const { PATH } = process.env;
  t.after(() => { process.env.PATH = PATH; });
  const full = [preferredHost(), hostNames()];
  process.env.PATH = "/usr/bin:/bin";
  assert.deepEqual([preferredHost(), hostNames()], full);
});
