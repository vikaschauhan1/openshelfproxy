import { describe, expect, it } from "vitest";
import { DohResolver, DnsError } from "../src/dns/doh-resolver.js";
import { decodeResponse, encodeQuery } from "../src/dns/wire.js";

function nameBytes(name: string): Buffer {
  return Buffer.concat([...name.split(".").map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0])]);
}

/** Builds a response with compression pointers back to the question name. */
function buildResponse(name: string, qtype: number, answers: { type: number; ttl: number; rdata: Buffer }[], rcode = 0): Buffer {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0x8180 | rcode, 2);
  header.writeUInt16BE(1, 4);
  header.writeUInt16BE(answers.length, 6);
  const question = Buffer.concat([nameBytes(name), Buffer.alloc(4)]);
  question.writeUInt16BE(qtype, question.length - 4);
  question.writeUInt16BE(1, question.length - 2);
  const recs = answers.map((a) => {
    const r = Buffer.alloc(12 + a.rdata.length);
    r.writeUInt16BE(0xc00c, 0);
    r.writeUInt16BE(a.type, 2);
    r.writeUInt16BE(1, 4);
    r.writeUInt32BE(a.ttl, 6);
    r.writeUInt16BE(a.rdata.length, 10);
    a.rdata.copy(r, 12);
    return r;
  });
  return Buffer.concat([header, question, ...recs]);
}

const A = (ip: string, ttl = 300) => ({ type: 1, ttl, rdata: Buffer.from(ip.split(".").map(Number)) });
const AAAA = (ttl = 300) => ({ type: 28, ttl, rdata: Buffer.from("20010db8000000000000000000000001", "hex") });

function qtypeOf(body: Uint8Array): number {
  const buf = Buffer.from(body);
  return buf.readUInt16BE(buf.length - 4);
}

function mockFetch(handler: (url: string, qtype: number) => Buffer | Error) {
  const calls: { url: string; qtype: number }[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    const qtype = qtypeOf(init.body as Uint8Array);
    calls.push({ url, qtype });
    const out = handler(url, qtype);
    if (out instanceof Error) throw out;
    return new Response(new Uint8Array(out), { status: 200 });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe("DNS wire format", () => {
  it("encodes an RFC 8484 style query", () => {
    const q = encodeQuery("example.com", "A");
    expect(q.readUInt16BE(0)).toBe(0);
    expect(q.readUInt16BE(2)).toBe(0x0100);
    expect(q.readUInt16BE(4)).toBe(1);
    expect(q.subarray(12, 25).toString("latin1")).toBe("\x07example\x03com\x00");
    expect(q.readUInt16BE(q.length - 4)).toBe(1);
  });

  it("decodes A and AAAA answers with compression and takes the minimum TTL", () => {
    const res = buildResponse("example.com", 1, [A("93.184.216.34", 120), AAAA(60)]);
    expect(decodeResponse(res)).toEqual({ rcode: 0, addresses: ["93.184.216.34", "2001:db8:0:0:0:0:0:1"], ttl: 60 });
  });

  it("rejects truncated data", () => {
    expect(() => decodeResponse(Buffer.alloc(5))).toThrow();
  });
});

describe("DohResolver", () => {
  const endpoints = ["https://1.1.1.1/dns-query", "https://8.8.8.8/dns-query"];

  it("resolves, orders IPv4 first and caches by TTL", async () => {
    let now = 0;
    const { impl, calls } = mockFetch((_u, qtype) =>
      qtype === 1 ? buildResponse("example.com", 1, [A("93.184.216.34", 100)]) : buildResponse("example.com", 28, [AAAA(100)]),
    );
    const r = new DohResolver({ endpoints, fetchImpl: impl, now: () => now });
    expect(await r.resolve("Example.com")).toEqual(["93.184.216.34", "2001:db8:0:0:0:0:0:1"]);
    expect(calls).toHaveLength(2);
    await r.resolve("example.com");
    expect(calls).toHaveLength(2);
    now += 101_000;
    await r.resolve("example.com");
    expect(calls).toHaveLength(4);
  });

  it("falls back to the second resolver when the first fails", async () => {
    const { impl, calls } = mockFetch((url, qtype) =>
      url.includes("1.1.1.1") ? new Error("down") : buildResponse("a.test", qtype, qtype === 1 ? [A("1.2.3.4")] : []),
    );
    const r = new DohResolver({ endpoints, fetchImpl: impl });
    expect(await r.resolve("a.test")).toEqual(["1.2.3.4"]);
    expect(calls.some((c) => c.url.includes("8.8.8.8"))).toBe(true);
  });

  it("reports NXDOMAIN without trying system DNS", async () => {
    const { impl } = mockFetch((_u, qtype) => buildResponse("nope.test", qtype, [], 3));
    let systemCalled = false;
    const r = new DohResolver({
      endpoints,
      fetchImpl: impl,
      allowSystemDnsFallback: true,
      systemLookup: async () => {
        systemCalled = true;
        return ["9.9.9.9"];
      },
    });
    await expect(r.resolve("nope.test")).rejects.toMatchObject({ code: "NXDOMAIN" });
    expect(systemCalled).toBe(false);
  });

  it("fails with DNS_UNAVAILABLE when both resolvers fail and system DNS is off", async () => {
    const { impl } = mockFetch(() => new Error("down"));
    const r = new DohResolver({ endpoints, fetchImpl: impl });
    const err = await r.resolve("x.test").catch((e) => e);
    expect(err).toBeInstanceOf(DnsError);
    expect(err.code).toBe("DNS_UNAVAILABLE");
  });

  it("uses system DNS only when the option is enabled", async () => {
    const { impl } = mockFetch(() => new Error("down"));
    const r = new DohResolver({ endpoints, fetchImpl: impl, allowSystemDnsFallback: true, systemLookup: async () => ["9.9.9.9"] });
    expect(await r.resolve("x.test")).toEqual(["9.9.9.9"]);
  });

  it("returns IP literals untouched", async () => {
    const { impl, calls } = mockFetch(() => new Error("never"));
    const r = new DohResolver({ endpoints, fetchImpl: impl });
    expect(await r.resolve("8.8.8.8")).toEqual(["8.8.8.8"]);
    expect(calls).toHaveLength(0);
  });

  it("applies the system-DNS fallback setting live, without a restart", async () => {
    const { impl } = mockFetch(() => new Error("down"));
    let allowed = false;
    const r = new DohResolver({ endpoints, fetchImpl: impl, allowSystemDnsFallback: () => allowed, systemLookup: async () => ["9.9.9.9"] });
    await expect(r.resolve("live.test")).rejects.toMatchObject({ code: "DNS_UNAVAILABLE" });
    allowed = true;
    expect(await r.resolve("live.test")).toEqual(["9.9.9.9"]);
  });
});
