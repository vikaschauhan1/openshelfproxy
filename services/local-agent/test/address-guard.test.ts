import { describe, expect, it } from "vitest";
import { checkTargetName, isBlockedAddress, isLocalHostname } from "../src/proxy/address-guard.js";

describe("isBlockedAddress", () => {
  it.each([
    "127.0.0.1",
    "127.1.2.3",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.0.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "::1",
    "::",
    "fe80::1",
    "fd00:ec2::254",
    "fc00::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:169.254.169.254",
    "not-an-ip",
  ])("blocks %s", (ip) => {
    expect(isBlockedAddress(ip)).toBe(true);
  });

  it.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "93.184.216.34", "2606:4700:4700::1111", "::ffff:8.8.8.8"])("allows %s", (ip) => {
    expect(isBlockedAddress(ip)).toBe(false);
  });
});

describe("local names", () => {
  it.each(["localhost", "LOCALHOST.", "foo.localhost", "printer.local", "router", "metadata.google.internal", "nas.lan"])(
    "treats %s as local",
    (h) => expect(isLocalHostname(h)).toBe(true),
  );
  it.each(["example.com", "a.b.co.uk"])("treats %s as public", (h) => expect(isLocalHostname(h)).toBe(false));

  it("checks IP literals including bracketed IPv6", () => {
    expect(checkTargetName("192.168.0.1").ok).toBe(false);
    expect(checkTargetName("[::1]").ok).toBe(false);
    expect(checkTargetName("8.8.8.8").ok).toBe(true);
    expect(checkTargetName("example.com").ok).toBe(true);
  });
});
