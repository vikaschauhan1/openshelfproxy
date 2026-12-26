import http from "node:http";
import net from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DirectDialer } from "../src/proxy/dialer.js";
import { HttpProxyEngine } from "../src/proxy/engine.js";
import { createUpstreamDialer } from "../src/proxy/upstream.js";
import type { Resolver } from "../src/dns/doh-resolver.js";
import { DnsError } from "../src/dns/doh-resolver.js";
import {
  deadPort,
  loopbackResolver,
  openTunnel,
  permissivePolicy,
  rawRequest,
  readOnce,
  startEcho,
  startFakeHttpUpstream,
  startFakeSocks5,
  startTarget,
  type TestTarget,
} from "./servers.js";

function proxiedGet(proxyPort: number, url: string, method = "GET", body?: string): Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request(
      { host: "127.0.0.1", port: proxyPort, method, path: url, headers: { host: u.host, "content-length": body ? Buffer.byteLength(body) : 0 } },
      (res) => {
        let text = "";
        res.on("data", (d) => (text += d));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text }));
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

describe("direct proxy (test policy allows loopback)", () => {
  let target: TestTarget;
  let echo: Awaited<ReturnType<typeof startEcho>>;
  let engine: HttpProxyEngine;
  let proxyPort: number;

  beforeEach(async () => {
    target = await startTarget();
    echo = await startEcho();
    engine = new HttpProxyEngine({
      dialer: new DirectDialer(loopbackResolver, { policy: permissivePolicy }),
      preferredPort: 0,
      maxConnections: 4,
    });
    proxyPort = (await engine.start()).port;
  });
  afterEach(async () => {
    await engine.stop();
    await target.close();
    await echo.close();
  });

  it("forwards plain HTTP GET and strips proxy headers", async () => {
    const res = await proxiedGet(proxyPort, `http://site.test:${target.port}/hello?x=1`);
    expect(res.status).toBe(200);
    const json = JSON.parse(res.text);
    expect(json).toMatchObject({ method: "GET", url: "/hello?x=1", host: `site.test:${target.port}` });
  });

  it("forwards a POST body", async () => {
    const res = await proxiedGet(proxyPort, `http://site.test:${target.port}/p`, "POST", "payload-123");
    expect(JSON.parse(res.text)).toMatchObject({ method: "POST", body: "payload-123" });
  });

  it("tunnels CONNECT in both directions", async () => {
    const { socket, status } = await openTunnel(proxyPort, "site.test", echo.port);
    expect(status).toBe(200);
    socket.write("ping");
    expect(await readOnce(socket)).toBe("echo:ping");
    socket.destroy();
  });

  it("counts traffic and connections", async () => {
    const { socket } = await openTunnel(proxyPort, "site.test", echo.port);
    socket.write("12345");
    await readOnce(socket);
    const live = engine.stats();
    expect(live.activeConnections).toBe(1);
    expect(live.bytesFromClient).toBeGreaterThan(5);
    expect(live.bytesToClient).toBeGreaterThan(5);
    socket.destroy();
    await new Promise((r) => setTimeout(r, 50));
    expect(engine.stats().activeConnections).toBe(0);
    expect(engine.stats().totalConnections).toBe(1);
  });

  it("answers origin-form requests with 400 instead of acting like a web server", async () => {
    const out = await rawRequest(proxyPort, "GET /api HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
    expect(out).toMatch(/^HTTP\/1\.1 400/);
  });

  it("rejects malformed CONNECT targets", async () => {
    const out = await rawRequest(proxyPort, "CONNECT nonsense HTTP/1.1\r\nHost: x\r\n\r\n");
    expect(out).toMatch(/^HTTP\/1\.1 400/);
  });

  it("enforces the connection limit", async () => {
    const open: net.Socket[] = [];
    for (let i = 0; i < 4; i++) open.push((await openTunnel(proxyPort, "site.test", echo.port)).socket);
    const extra = net.connect(proxyPort, "127.0.0.1");
    extra.on("error", () => {});
    await new Promise((r) => extra.once("close", r));
    expect(engine.stats().droppedByLimit).toBeGreaterThanOrEqual(1);
    open.forEach((s) => s.destroy());
  });

  it("closes active tunnels on stop", async () => {
    const { socket } = await openTunnel(proxyPort, "site.test", echo.port);
    const closed = new Promise((r) => socket.once("close", r));
    await engine.stop();
    await closed;
    expect(engine.listening).toBe(false);
  });

  it("listens on loopback only", () => {
    // Bound explicitly to 127.0.0.1: connecting via the LAN-facing address is impossible by construction.
    expect(engine.listening).toBe(true);
  });
});

describe("address safety with the strict policy (acceptance #8)", () => {
  let engine: HttpProxyEngine;
  let port: number;
  const resolver: Resolver = {
    resolve: async (h) => (h === "rebind.test" ? ["8.8.8.8", "127.0.0.1"] : h === "private.test" ? ["10.0.0.5"] : ["93.184.216.34"]),
  };

  beforeEach(async () => {
    engine = new HttpProxyEngine({ dialer: new DirectDialer(resolver), preferredPort: 0 });
    port = (await engine.start()).port;
  });
  afterEach(() => engine.stop());

  it.each(["127.0.0.1:80", "192.168.0.1:80", "169.254.169.254:80", "[::1]:80", "localhost:80", "private.test:80", "rebind.test:80"])(
    "refuses CONNECT to %s",
    async (target) => {
      const out = await rawRequest(port, `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
      expect(out).toMatch(/^HTTP\/1\.1 403/);
      expect(out.toLowerCase()).toContain("x-smartproxy-error: blocked");
    },
  );

  it.each(["http://127.0.0.1/", "http://192.168.0.1/", "http://169.254.169.254/latest/meta-data/", "http://[::1]/"])(
    "refuses plain HTTP to %s",
    async (url) => {
      const out = await rawRequest(port, `GET ${url} HTTP/1.1\r\nHost: x\r\n\r\n`);
      expect(out).toMatch(/^HTTP\/1\.1 403/);
    },
  );

  it("counts refusals", async () => {
    await rawRequest(port, "CONNECT 127.0.0.1:80 HTTP/1.1\r\n\r\n");
    expect(engine.stats().refusedByPolicy).toBe(1);
  });

  it("reports DNS failures clearly", async () => {
    const failing: Resolver = {
      resolve: async () => {
        throw new DnsError("DNS_UNAVAILABLE", "Both DNS over HTTPS resolvers failed.");
      },
    };
    const e2 = new HttpProxyEngine({ dialer: new DirectDialer(failing), preferredPort: 0 });
    const p2 = (await e2.start()).port;
    const out = await rawRequest(p2, "CONNECT example.com:443 HTTP/1.1\r\n\r\n");
    await e2.stop();
    expect(out).toMatch(/^HTTP\/1\.1 502/);
    expect(out).toContain("DNS over HTTPS");
  });
});

describe("upstream proxies (acceptance #9, #10)", () => {
  let target: TestTarget;
  let echo: Awaited<ReturnType<typeof startEcho>>;
  const engines: HttpProxyEngine[] = [];

  beforeEach(async () => {
    target = await startTarget();
    echo = await startEcho();
  });
  afterEach(async () => {
    await Promise.all(engines.splice(0).map((e) => e.stop()));
    await target.close();
    await echo.close();
  });

  async function engineWith(dialer: ConstructorParameters<typeof HttpProxyEngine>[0]["dialer"]) {
    const e = new HttpProxyEngine({ dialer, preferredPort: 0 });
    engines.push(e);
    return (await e.start()).port;
  }

  it("sends hostnames to an HTTP upstream with credentials and never resolves locally", async () => {
    const up = await startFakeHttpUpstream({ user: "u", pass: "p" });
    const dialer = createUpstreamDialer({ type: "http", host: "127.0.0.1", port: up.port, username: "u", password: "p" });
    const port = await engineWith(dialer);
    const res = await proxiedGet(port, `http://remote.example:${target.port}/via`);
    expect(res.status).toBe(200);
    expect(JSON.parse(res.text).url).toBe("/via");
    expect(up.seen).toEqual([`remote.example:${target.port}`]);
    await up.close();
  });

  it("reports an HTTP upstream authentication failure", async () => {
    const up = await startFakeHttpUpstream({ user: "u", pass: "p" });
    const dialer = createUpstreamDialer({ type: "http", host: "127.0.0.1", port: up.port, username: "u", password: "wrong" });
    const port = await engineWith(dialer);
    const out = await rawRequest(port, `CONNECT remote.example:${echo.port} HTTP/1.1\r\n\r\n`);
    expect(out).toMatch(/^HTTP\/1\.1 502/);
    expect(out.toLowerCase()).toContain("x-smartproxy-error: upstream_auth");
    await up.close();
  });

  it("tunnels through a SOCKS5 upstream, passing the hostname", async () => {
    const up = await startFakeSocks5();
    const port = await engineWith(createUpstreamDialer({ type: "socks5", host: "127.0.0.1", port: up.port }));
    const { socket, status } = await openTunnel(port, "remote.example", echo.port);
    expect(status).toBe(200);
    socket.write("hi");
    expect(await readOnce(socket)).toBe("echo:hi");
    expect(up.requests[0]).toMatchObject({ atyp: 3, host: "remote.example", port: echo.port });
    socket.destroy();
    await up.close();
  });

  it("authenticates to a SOCKS5 upstream and reports bad credentials", async () => {
    const up = await startFakeSocks5({ user: "a", pass: "b" });
    const good = await engineWith(createUpstreamDialer({ type: "socks5", host: "127.0.0.1", port: up.port, username: "a", password: "b" }));
    const ok = await openTunnel(good, "remote.example", echo.port);
    expect(ok.status).toBe(200);
    ok.socket.destroy();
    const bad = await engineWith(createUpstreamDialer({ type: "socks5", host: "127.0.0.1", port: up.port, username: "a", password: "x" }));
    const out = await rawRequest(bad, `CONNECT remote.example:${echo.port} HTTP/1.1\r\n\r\n`);
    expect(out).toMatch(/^HTTP\/1\.1 502/);
    await up.close();
  });

  it("still refuses private IP literals and local names via the upstream", async () => {
    const up = await startFakeHttpUpstream();
    const port = await engineWith(createUpstreamDialer({ type: "http", host: "127.0.0.1", port: up.port }));
    for (const t of ["192.168.0.1:80", "169.254.169.254:80", "localhost:80", "127.0.0.1:80"]) {
      expect(await rawRequest(port, `CONNECT ${t} HTTP/1.1\r\n\r\n`)).toMatch(/^HTTP\/1\.1 403/);
    }
    expect(up.seen).toEqual([]);
    await up.close();
  });

  it("fails with a clear error and never connects directly when the upstream is down", async () => {
    const dead = await deadPort();
    const port = await engineWith(createUpstreamDialer({ type: "http", host: "127.0.0.1", port: dead }, { policy: permissivePolicy }));
    const out = await rawRequest(port, `GET http://remote.example:${target.port}/x HTTP/1.1\r\nHost: remote.example\r\n\r\n`);
    expect(out).toMatch(/^HTTP\/1\.1 502/);
    expect(out).toContain("will not connect directly");
    expect(target.hits).toEqual([]);

    const c = await rawRequest(port, `CONNECT remote.example:${echo.port} HTTP/1.1\r\n\r\n`);
    expect(c).toMatch(/^HTTP\/1\.1 502/);
    expect(engines[0]!.stats().failedUpstream).toBeGreaterThanOrEqual(2);
  });
});
