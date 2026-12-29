import "./support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import test from "node:test";
import { allowed, fromHere, hostNames, inCidr, isPrivate, mayPair, normalizeIp, placeOf, preferredHost } from "../lib/net.mjs";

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
  assert.ok(inCidr("2001:db8::5", "::/0"));
  assert.ok(inCidr("192.168.1.20", "192.168.1.20"));
  assert.ok(!inCidr("192.168.1.21", "192.168.1.20"));
  assert.ok(inCidr("fd00::7", "fd00::7"));
  assert.ok(!inCidr("fd00::8", "fd00::7"));
  assert.ok(inCidr("192.168.1.20", " 192.168.1.0 / 24 "));
});

test("an entry that somebody mistyped lets nobody in, and breaks nothing", () => {
  const everybody = ["203.0.113.9", "10.20.0.1", "127.0.0.1", "2001:db8::5", "fd00::7", "::1"];
  for (const entry of ["10.20.0.0/", "10.20.0.0/ ", "0.0.0.0/", "/", "/0", "", "10.20.0.0/x", "10.20.0.0/33", "10.20.0.0/-1", "10.20.0.0/0x8", "10.20.0.0/1e0", "10.20.0.0/8.0", "10.20.0", "10.20.0.", "10.20.0.*/8", "...", ".../0", "home", "null",
    "fd00::/", "fd00::/x", "fd00::/129", "fd00::/-1", "fd00::/1.5", "::/", ":/0", ":::/0", "fd00:::7/8"]) {
    assert.deepEqual(everybody.filter((ip) => inCidr(ip, entry)), [], JSON.stringify(entry));
    assert.ok(!allowed("203.0.113.9", [entry]) && !everybody.some((ip) => mayPair(ip, [entry])), JSON.stringify(entry));
  }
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
  // A setting that takes in a VPN makes that a home, but never this computer: also if it names its address, as it has to where the phone is on another network.
  assert.deepEqual(places(["100.64.0.0/10"], [phone, vpn, "100.101.102.103"]), ["", "home", "here"]);
  for (const all of ["0.0.0.0/0", "192.168.7.0/24", "192.168.0.0/16"]) assert.deepEqual(places([all], [phone, ...mine]), ["home", ...mine.map(() => "here")], all);
  for (const own of ["192.168.7.20", "192.168.7.20/32"]) assert.deepEqual(places(["10.0.0.0/8", own], ["10.1.2.3", "192.168.7.20", "127.0.0.1", phone]), ["home", "here", "here", ""], own);
  for (const tests of ["127.0.0.0/8", "127.0.0.1", "127.0.0.0/1"]) assert.deepEqual(places([tests], ["127.0.0.1", "192.168.7.20", "100.101.102.103"]), ["home", "here", "here"], tests);
  // A network card without a cable, or Docker's bridge with nothing on it: Node doesn't name its address, but Linux has it written down.
  const read = fs.readFileSync, trie = "Local:\n  +-- 0.0.0.0/0 3 0 5\n     +-- 192.168.7.0/24 2 0 2\n        |-- 192.168.7.0\n           /24 link UNICAST\n        |-- 192.168.7.44\n           /32 host LOCAL\n        |-- 192.168.7.255\n           /32 link BROADCAST\n";
  assert.deepEqual(places([], ["192.168.7.44"]), ["home"]);
  t.mock.method(fs, "readFileSync", (file, ...more) => (file === "/proc/net/fib_trie" ? trie : read(file, ...more)));
  assert.deepEqual(places([], ["192.168.7.44", "192.168.7.255", phone, "192.168.7.20"]), ["here", "home", "home", "here"]);
  // Phones that come by way of a program on this computer have to be let in by its own address there. Its address on the network is in what people
  // write down for their phones, and doesn't count.
  for (const [ip, from, may] of [["127.0.0.1", ["127.0.0.1"], true], ["127.0.0.1", ["10.0.0.0/8", "127.0.0.0/8"], true], ["127.0.0.1", ["0.0.0.0/0"], false], ["127.0.0.1", [], false], ["127.0.0.1", undefined, false], ["192.168.7.20", ["192.168.7.20/32", "192.168.7.0/24", "127.0.0.1"], false]]) assert.equal(fromHere(ip, from), may, `${ip} ${from}`);
  // The networks alone don't tell this computer apart, so nothing asks mayPair() but placeOf().
  assert.deepEqual([phone, "192.168.7.20", "127.0.0.1", vpn].map((ip) => mayPair(ip)), [true, true, false, false]);
});

test("phones get the same address and name from a program with a short PATH", (t) => {
  const { PATH } = process.env;
  t.after(() => { process.env.PATH = PATH; });
  const full = [preferredHost(), hostNames()];
  process.env.PATH = "/usr/bin:/bin";
  assert.deepEqual([preferredHost(), hostNames()], full);
});
