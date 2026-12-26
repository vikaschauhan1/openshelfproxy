import http from "node:http";
import net from "node:net";
import type { AddressInfo } from "node:net";
import type { Resolver } from "../src/dns/doh-resolver.js";
import type { AddressPolicy } from "../src/proxy/dialer.js";

export const permissivePolicy: AddressPolicy = {
  checkName: () => ({ ok: true }),
  isBlockedAddress: () => false,
};

/** Maps every name to 127.0.0.1 so tests can use names while talking to local test servers. */
export const loopbackResolver: Resolver = { resolve: async () => ["127.0.0.1"] };

export async function listenOn<T extends net.Server>(server: T): Promise<number> {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return (server.address() as AddressInfo).port;
}

export function closeServer(server: net.Server): Promise<void> {
  return new Promise((r) => {
    (server as http.Server).closeAllConnections?.();
    server.close(() => r());
  });
}

export interface TestTarget {
  port: number;
  hits: string[];
  close(): Promise<void>;
}

/** Plain HTTP server that echoes request details as JSON. */
export async function startTarget(): Promise<TestTarget> {
  const hits: string[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      hits.push(`${req.method} ${req.url}`);
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          method: req.method,
          url: req.url,
          host: req.headers.host,
          proxyAuth: req.headers["proxy-authorization"] ?? null,
          body: Buffer.concat(chunks).toString(),
        }),
      );
    });
  });
  const port = await listenOn(server);
  return { port, hits, close: () => closeServer(server) };
}

/** TCP server that answers every chunk with "echo:" + chunk. */
export async function startEcho(): Promise<{ port: number; close(): Promise<void> }> {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((s) => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
    s.on("error", () => {});
    s.on("data", (d) => s.write(Buffer.concat([Buffer.from("echo:"), d])));
  });
  const port = await listenOn(server);
  return {
    port,
    close: () =>
      new Promise((r) => {
        for (const s of sockets) s.destroy();
        server.close(() => r());
      }),
  };
}

/** Sends a raw request to the proxy and returns the full response text. */
export function rawRequest(proxyPort: number, payload: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const s = net.connect(proxyPort, "127.0.0.1", () => s.write(payload));
    let out = "";
    s.on("data", (d) => (out += d.toString("latin1")));
    s.on("close", () => resolve(out));
    s.on("error", reject);
    s.setTimeout(5000, () => s.destroy(new Error("raw request timeout")));
  });
}

/** Opens a CONNECT tunnel and returns the established socket. */
export function openTunnel(proxyPort: number, host: string, port: number): Promise<{ socket: net.Socket; status: number }> {
  return new Promise((resolve, reject) => {
    const s = net.connect(proxyPort, "127.0.0.1", () => s.write(`CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\n\r\n`));
    let buf = "";
    const onData = (d: Buffer) => {
      buf += d.toString("latin1");
      const end = buf.indexOf("\r\n\r\n");
      if (end < 0) return;
      s.off("data", onData);
      const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(buf)?.[1]);
      const rest = buf.slice(end + 4);
      if (rest) s.unshift(Buffer.from(rest, "latin1"));
      resolve({ socket: s, status });
    };
    s.on("data", onData);
    s.on("error", reject);
  });
}

export function readOnce(socket: net.Socket): Promise<string> {
  return new Promise((resolve) => socket.once("data", (d) => resolve(d.toString())));
}

/** Minimal HTTP proxy that supports CONNECT only, optionally demanding Basic auth. */
export async function startFakeHttpUpstream(auth?: { user: string; pass: string }) {
  const seen: string[] = [];
  const server = http.createServer((_q, res) => res.writeHead(405).end());
  server.on("connect", (req, socket, head) => {
    seen.push(req.url ?? "");
    socket.on("error", () => {});
    if (auth) {
      const expected = "Basic " + Buffer.from(`${auth.user}:${auth.pass}`).toString("base64");
      if (req.headers["proxy-authorization"] !== expected) {
        socket.end("HTTP/1.1 407 Proxy Authentication Required\r\nConnection: close\r\n\r\n");
        return;
      }
    }
    const port = Number((req.url ?? "").split(":").pop());
    const out = net.connect(port, "127.0.0.1"); // every destination is redirected to the local test server
    out.on("error", () => socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"));
    out.on("connect", () => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) out.write(head);
      out.pipe(socket);
      socket.pipe(out);
    });
  });
  const port = await listenOn(server);
  return { port, seen, close: () => closeServer(server) };
}

/** Minimal SOCKS5 server (CONNECT, no-auth or username/password). Everything it connects to is redirected to 127.0.0.1. */
export async function startFakeSocks5(auth?: { user: string; pass: string }) {
  const requests: { atyp: number; host: string; port: number }[] = [];
  const sockets = new Set<net.Socket>();
  const server = net.createServer((client) => {
    sockets.add(client);
    client.on("close", () => sockets.delete(client));
    client.on("error", () => {});
    let stage: "greet" | "auth" | "request" | "piping" = "greet";
    let buf = Buffer.alloc(0);
    client.on("data", (chunk) => {
      if (stage === "piping") return;
      buf = Buffer.concat([buf, chunk]);
      if (stage === "greet" && buf.length >= 2 && buf.length >= 2 + (buf[1] ?? 0)) {
        buf = buf.subarray(2 + (buf[1] ?? 0));
        if (auth) {
          client.write(Buffer.from([5, 2]));
          stage = "auth";
        } else {
          client.write(Buffer.from([5, 0]));
          stage = "request";
        }
      }
      if (stage === "auth" && buf.length >= 2) {
        const ulen = buf[1] ?? 0;
        if (buf.length >= 3 + ulen) {
          const plen = buf[2 + ulen] ?? 0;
          if (buf.length >= 3 + ulen + plen) {
            const user = buf.subarray(2, 2 + ulen).toString();
            const pass = buf.subarray(3 + ulen, 3 + ulen + plen).toString();
            buf = buf.subarray(3 + ulen + plen);
            if (user === auth?.user && pass === auth?.pass) {
              client.write(Buffer.from([1, 0]));
              stage = "request";
            } else {
              client.end(Buffer.from([1, 1]));
              return;
            }
          }
        }
      }
      if (stage === "request" && buf.length >= 5) {
        const atyp = buf[3] ?? 0;
        const addrLen = atyp === 1 ? 4 : atyp === 4 ? 16 : (buf[4] ?? 0) + 1;
        if (buf.length < 4 + addrLen + 2) return;
        const host = atyp === 3 ? buf.subarray(5, 4 + addrLen).toString() : atyp === 1 ? [...buf.subarray(4, 8)].join(".") : "ipv6";
        const port = buf.readUInt16BE(4 + addrLen);
        requests.push({ atyp, host, port });
        stage = "piping";
        const out = net.connect(port, "127.0.0.1");
        out.on("error", () => client.end(Buffer.from([5, 5, 0, 1, 0, 0, 0, 0, 0, 0])));
        out.on("connect", () => {
          client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
          out.pipe(client);
          client.pipe(out);
        });
      }
    });
  });
  const port = await listenOn(server);
  return {
    port,
    requests,
    close: () =>
      new Promise<void>((r) => {
        for (const s of sockets) s.destroy();
        server.close(() => r());
      }),
  };
}

/** A port that nothing is listening on. */
export async function deadPort(): Promise<number> {
  const s = net.createServer();
  const port = await listenOn(s);
  await closeServer(s);
  return port;
}
