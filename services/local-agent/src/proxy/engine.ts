import { EventEmitter } from "node:events";
import http from "node:http";
import net from "node:net";
import type { Dialer } from "./dialer.js";
import { bareHost, DialError } from "./dialer.js";
import type { ClientRegistry } from "./clients.js";
import { nullLogger, type Logger } from "../util/logger.js";

export interface ProxyStats {
  activeConnections: number;
  totalConnections: number;
  bytesFromClient: number;
  bytesToClient: number;
  refusedByPolicy: number;
  droppedByLimit: number;
  failedUpstream: number;
  rejectedClients: number;
  authFailures: number;
}

export interface ProxyEngine {
  start(): Promise<{ host: string; port: number }>;
  stop(): Promise<void>;
  stats(): ProxyStats;
  readonly listening: boolean;
}

export type AuthDecision = { ok: true; authenticated: boolean; approved: boolean } | { ok: false };

/** Applied to every connection when the proxy is reachable from other devices. */
export interface AccessControl {
  /** Called when a connection arrives. Return false to drop it before reading anything. */
  allowConnection(remoteAddress: string): boolean;
  /** Called for each proxy request with the Proxy-Authorization header (if any). */
  authorize(remoteAddress: string, proxyAuthorization: string | undefined): AuthDecision;
}

export function normalizeRemote(address: string | undefined): string {
  return (address ?? "").replace(/^::ffff:/i, "");
}

export interface EngineOptions {
  dialer: Dialer;
  logger?: Logger;
  preferredPort?: number;
  /** Defaults to loopback. Sharing mode passes a private LAN address, never 0.0.0.0. */
  listenHost?: string;
  access?: AccessControl;
  clients?: ClientRegistry;
  maxConnections?: number;
  idleTimeoutMs?: number;
  headersTimeoutMs?: number;
}

const LOOPBACK = "127.0.0.1";
const HOP_BY_HOP = new Set([
  "connection",
  "proxy-connection",
  "proxy-authorization",
  "proxy-authenticate",
  "keep-alive",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

const REASONS: Record<number, string> = {
  400: "Bad Request",
  403: "Forbidden",
  499: "Client Closed Request",
  502: "Bad Gateway",
  504: "Gateway Timeout",
};

export function parseAuthority(authority: string): { host: string; port: number } | null {
  const m = /^(\[[0-9a-fA-F:.]+\]|[^:\s/\\@\[\]]+):(\d{1,5})$/.exec(authority);
  if (!m?.[1] || !m[2]) return null;
  const port = Number(m[2]);
  if (port < 1 || port > 65535) return null;
  return { host: m[1], port };
}

function errorResponse(err: unknown): { status: number; code: string; message: string } {
  if (err instanceof DialError) return { status: err.status, code: err.code, message: err.message };
  return { status: 502, code: "ERROR", message: "Smart Proxy could not complete the request." };
}

/** HTTP/1.1 forward proxy with CONNECT tunnelling. Listens on loopback only. */
export class HttpProxyEngine extends EventEmitter implements ProxyEngine {
  private server: http.Server | null = null;
  private readonly sockets = new Set<net.Socket>();
  private readonly log: Logger;
  private readonly counters = {
    total: 0,
    closedFromClient: 0,
    closedToClient: 0,
    refused: 0,
    dropped: 0,
    failedUpstream: 0,
    rejectedClients: 0,
    authFailures: 0,
  };

  constructor(private readonly opts: EngineOptions) {
    super();
    this.log = opts.logger ?? nullLogger;
  }

  get listening(): boolean {
    return this.server?.listening ?? false;
  }

  async start(): Promise<{ host: string; port: number }> {
    if (this.server) throw new Error("proxy engine already started");
    const server = http.createServer(
      { headersTimeout: this.opts.headersTimeoutMs ?? 15_000, requestTimeout: 0, keepAliveTimeout: 5_000 },
      (req, res) => void this.onRequest(req, res),
    );
    server.maxConnections = this.opts.maxConnections ?? 256;
    server.on("connect", (req, socket, head) => void this.onConnect(req, socket as net.Socket, head));
    server.on("connection", (socket) => this.track(socket));
    server.on("drop", () => {
      this.counters.dropped++;
    });
    server.on("clientError", (_err, socket) => {
      if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      else socket.destroy();
    });
    const preferred = this.opts.preferredPort ?? 8080;
    const host = this.opts.listenHost ?? LOOPBACK;
    const port = await listen(server, host, preferred).catch((err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE" || err.code === "EACCES") return listen(server, host, 0);
      throw err;
    });
    this.server = server;
    this.log.info("proxy listening", { host, port });
    return { host, port };
  }

  async stop(): Promise<void> {
    const server = this.server;
    if (!server) return;
    this.server = null;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      for (const s of this.sockets) s.destroy();
    });
    this.log.info("proxy stopped");
  }

  stats(): ProxyStats {
    let fromClient = this.counters.closedFromClient;
    let toClient = this.counters.closedToClient;
    for (const s of this.sockets) {
      fromClient += s.bytesRead;
      toClient += s.bytesWritten;
    }
    return {
      activeConnections: this.sockets.size,
      totalConnections: this.counters.total,
      bytesFromClient: fromClient,
      bytesToClient: toClient,
      refusedByPolicy: this.counters.refused,
      droppedByLimit: this.counters.dropped,
      failedUpstream: this.counters.failedUpstream,
      rejectedClients: this.counters.rejectedClients,
      authFailures: this.counters.authFailures,
    };
  }

  private track(socket: net.Socket): void {
    const remote = normalizeRemote(socket.remoteAddress);
    const { access, clients } = this.opts;
    if (access && !access.allowConnection(remote)) {
      this.counters.rejectedClients++;
      socket.on("error", () => {});
      socket.destroy();
      return;
    }
    clients?.open(remote, socket, { authenticated: false, approved: false });
    this.sockets.add(socket);
    this.counters.total++;
    socket.setTimeout(this.opts.idleTimeoutMs ?? 120_000, () => socket.destroy());
    socket.on("error", () => {});
    socket.once("close", () => {
      this.sockets.delete(socket);
      this.counters.closedFromClient += socket.bytesRead;
      this.counters.closedToClient += socket.bytesWritten;
      clients?.close(remote, socket, socket.bytesRead, socket.bytesWritten);
    });
  }

  private note(err: unknown): void {
    if (err instanceof DialError) {
      if (err.code === "BLOCKED") this.counters.refused++;
      else if (err.code === "UPSTREAM" || err.code === "UPSTREAM_AUTH") this.counters.failedUpstream++;
      // Only the category is logged, never the destination.
      this.log.debug("dial failed", { code: err.code });
      this.emit("dial-error", err.code);
    }
  }

  /** Returns true when the request may proceed. Otherwise the caller must answer 407. */
  private authorized(req: http.IncomingMessage): boolean {
    const { access, clients } = this.opts;
    if (!access) return true;
    const remote = normalizeRemote(req.socket.remoteAddress);
    const d = access.authorize(remote, req.headers["proxy-authorization"]);
    if (!d.ok) {
      this.counters.authFailures++;
      return false;
    }
    clients?.mark(remote, { authenticated: d.authenticated, approved: d.approved });
    return true;
  }

  private async onRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const reject = (status: number, message: string, code = "ERROR") => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const body = `Smart Proxy: ${message}\n`;
      res.writeHead(status, REASONS[status] ?? "Error", {
        "content-type": "text/plain; charset=utf-8",
        "content-length": Buffer.byteLength(body),
        "x-smartproxy-error": code,
        connection: "close",
      });
      res.end(body);
    };

    if (!this.authorized(req)) {
      const body = "Smart Proxy: proxy authentication required.\n";
      res.writeHead(407, "Proxy Authentication Required", {
        "proxy-authenticate": 'Basic realm="Smart Proxy"',
        "content-type": "text/plain; charset=utf-8",
        "content-length": Buffer.byteLength(body),
        connection: "close",
      });
      res.end(body);
      return;
    }

    let url: URL;
    try {
      if (!req.url || !req.url.toLowerCase().startsWith("http://")) throw new Error("not absolute-form");
      url = new URL(req.url);
    } catch {
      reject(400, "this is a proxy server, not a website. Use it as an HTTP proxy.");
      return;
    }
    const host = bareHost(url.hostname);
    const port = url.port ? Number(url.port) : 80;

    const abort = new AbortController();
    res.once("close", () => abort.abort());
    let upstreamSocket: net.Socket;
    try {
      upstreamSocket = await this.opts.dialer.dial(host, port, abort.signal);
    } catch (err) {
      this.note(err);
      const r = errorResponse(err);
      reject(r.status, r.message, r.code);
      return;
    }

    const headers: http.OutgoingHttpHeaders = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (!HOP_BY_HOP.has(name) && value !== undefined) headers[name] = value;
    }
    headers.connection = "close";

    const outbound = http.request({
      createConnection: () => upstreamSocket,
      method: req.method,
      path: `${url.pathname}${url.search}`,
      headers,
      setHost: false,
    });
    outbound.setTimeout(this.opts.idleTimeoutMs ?? 120_000, () => outbound.destroy(new Error("timeout")));
    outbound.once("response", (upRes) => {
      const out: http.OutgoingHttpHeaders = {};
      for (const [name, value] of Object.entries(upRes.headers)) {
        if (!HOP_BY_HOP.has(name) && value !== undefined) out[name] = value;
      }
      res.writeHead(upRes.statusCode ?? 502, upRes.statusMessage, out);
      upRes.pipe(res);
      upRes.once("error", () => res.destroy());
    });
    outbound.once("error", (err: NodeJS.ErrnoException) => {
      if (err.message === "timeout") reject(504, "the site did not answer in time.", "TIMEOUT");
      else reject(502, "the connection to the site failed.", "CONNECT");
    });
    res.once("close", () => outbound.destroy());
    req.pipe(outbound);
  }

  private async onConnect(req: http.IncomingMessage, client: net.Socket, head: Buffer): Promise<void> {
    const fail = (status: number, message: string, code: string) => {
      if (client.destroyed) return;
      const body = `Smart Proxy: ${message}\n`;
      client.end(
        `HTTP/1.1 ${status} ${REASONS[status] ?? "Error"}\r\nContent-Type: text/plain; charset=utf-8\r\n` +
          `Content-Length: ${Buffer.byteLength(body)}\r\nX-SmartProxy-Error: ${code}\r\nConnection: close\r\n\r\n${body}`,
      );
    };

    if (!this.authorized(req)) {
      client.end(
        'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="Smart Proxy"\r\n' +
          "Content-Length: 0\r\nConnection: close\r\n\r\n",
      );
      return;
    }
    const target = parseAuthority(req.url ?? "");
    if (!target) {
      fail(400, "invalid CONNECT target.", "BAD_TARGET");
      return;
    }
    const abort = new AbortController();
    client.once("close", () => abort.abort());
    let remote: net.Socket;
    try {
      remote = await this.opts.dialer.dial(target.host, target.port, abort.signal);
    } catch (err) {
      this.note(err);
      const r = errorResponse(err);
      fail(r.status, r.message, r.code);
      return;
    }
    if (client.destroyed) {
      remote.destroy();
      return;
    }
    remote.on("error", () => client.destroy());
    remote.setTimeout(this.opts.idleTimeoutMs ?? 120_000, () => remote.destroy());
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length > 0) remote.write(head);
    remote.pipe(client);
    client.pipe(remote);
    client.once("close", () => remote.destroy());
    remote.once("close", () => client.destroy());
  }
}

function listen(server: http.Server, host: string, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error) => {
      server.removeListener("listening", onListening);
      reject(err);
    };
    const onListening = () => {
      server.removeListener("error", onError);
      resolve((server.address() as net.AddressInfo).port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}
