import { describe, expect, it } from "vitest";
import { evaluatePac, parsePacResult } from "../src/network/discovery.js";

describe("WPAD/PAC discovery", () => {
  it("parses valid proxy hops and ignores DIRECT", () => {
    expect(parsePacResult("PROXY 192.168.29.76:8080; DIRECT")).toEqual([
      { type: "http", host: "192.168.29.76", port: 8080 },
    ]);
    expect(parsePacResult("SOCKS5 10.0.0.5:1080")).toEqual([
      { type: "socks5", host: "10.0.0.5", port: 1080 },
    ]);
  });

  it("rejects loopback and invalid hosts", () => {
    expect(parsePacResult("PROXY 127.0.0.1:8080; PROXY localhost:3128; PROXY 0.0.0.0:8080")).toEqual([]);
  });

  it("evaluates per-URL PAC routing", () => {
    const pac = `
      function FindProxyForURL(url, host) {
        if (dnsDomainIs(host, ".internal.corp")) return "PROXY 10.1.1.2:3128";
        return "PROXY 192.168.29.76:8080; DIRECT";
      }
    `;
    expect(evaluatePac(pac, "https://app.internal.corp/", "app.internal.corp")).toBe("PROXY 10.1.1.2:3128");
    expect(evaluatePac(pac, "https://example.com/", "example.com")).toBe("PROXY 192.168.29.76:8080; DIRECT");
  });
});
