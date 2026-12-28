import "./support/home.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { allowed, hostNames, inCidr, isPrivate, normalizeIp, preferredHost } from "../lib/net.mjs";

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

test("phones get the same address and name from a program with a short PATH", (t) => {
  const { PATH } = process.env;
  t.after(() => { process.env.PATH = PATH; });
  const full = [preferredHost(), hostNames()];
  process.env.PATH = "/usr/bin:/bin";
  assert.deepEqual([preferredHost(), hostNames()], full);
});
