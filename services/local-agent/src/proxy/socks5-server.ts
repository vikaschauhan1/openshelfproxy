import { EventEmitter } from "node:events";
import net, { isIP } from "node:net";
import { DialError, type Dialer } from "./dialer.js";
import { normalizeRemote, type AccessControl, type EngineOptions, type ProxyEngine, type ProxyStats } from "./engine.js";
import { SocketReader } from "./upstream.js";
import { nullLogger, type Logger } from "../util/logger.js";

const LOOPBACK = "127.0.0.1";

const REPLY = { ok: 0, general: 1, notAllowed: 2, netUnreachable: 3, hostUnreachable: 4, refused: 5, ttl: 6, cmdUnsupported: 7, atypUnsupported: 8 };

function replyFor(err: unknown): number {
  if (err instanceof DialError) {
    if (err.code === "BLOCKED") return REPLY.notAllowed;
    if (err.code === "DNS") return REPLY.hostUnreachable;
    if (err.code === "TIMEOUT") return REPLY.ttl;
    if (err.code === "CONNECT") return REPLY.refused;
  }
  return REPLY.general;
}

function ipv6String(b: Buffer): string {
  const g: string[] = [];
  for (let i = 0; i < 16; i += 2) g.push(b.readUInt16BE(i).toString(16));
  return g.join(":");
}

type Socks5Options = Omit<EngineOptions, "headersTimeoutMs"> & { dialer: Dialer; access?: AccessControl };

/** SOCKS5 server (RFC 1928) supporting CONNECT with no-auth or username/password (RFC 1929). */
export class Socks5Engine extends EventEmitter implements ProxyEngine {
  private server: net.Server | null = null;
  private readonly sockets = new Set<net.Socket>();
  private readonly log: Logger;
  private readonly c = { total: 0, fromClient: 0, toClient: 0, refused: 0, dropped: 0, failedUpstream: 0, rejected: 0, authFailures: 0 };

  constructor(private readonly opts: Socks5Options) {
    super();
    this.log = opts.logger ?? nullLogger;
  }

  get listening(): boolean {
    return this.server?.listening ?? false;
  }

  async start(): Promise<{ host: string; port: number }> {
    if (this.server) throw new Error("proxy engine already started");
    const server = net.createServer((s) => void this.onConnection(s));
    server.maxConnections = this.opts.maxConnections ?? 256;
    server.on("drop", () => this.c.dropped++);
    const host = this.opts.listenHost ?? LOOPBACK;
    const preferred = this.opts.preferredPort ?? 1080;
    const port = await listen(server, host, preferred).catch((err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE" || err.code === "EACCES") return listen(server, host, 0);
      throw err;
    });
    this.server = server;
    this.log.info("socks5 listening", { host, port });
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
  }

  stats(): ProxyStats {
    let from = this.c.fromClient;
    let to = this.c.toClient;
    for (const s of this.sockets) {
      from += s.bytesRead;
      to += s.bytesWritten;
    }
    return {
      activeConnections: this.sockets.size,
      totalConnections: this.c.total,
      bytesFromClient: from,
      bytesToClient: to,
      refusedByPolicy: this.c.refused,
      droppedByLimit: this.c.dropped,
      failedUpstream: this.c.failedUpstream,
      rejectedClients: this.c.rejected,
      authFailures: this.c.authFailures,
    };
  }

  private async onConnection(socket: net.Socket): Promise<void> {
    const remote = normalizeRemote(socket.remoteAddress);
    const { access, clients } = this.opts;
    socket.on("error", () => {});
    if (access && !access.allowConnection(remote)) {
      this.c.rejected++;
      socket.destroy();
      return;
    }
    this.c.total++;
    this.sockets.add(socket);
    clients?.open(remote, socket, { authenticated: false, approved: false });
    socket.setTimeout(this.opts.idleTimeoutMs ?? 120_000, () => socket.destroy());
    socket.once("close", () => {
      this.sockets.delete(socket);
      this.c.fromClient += socket.bytesRead;
      this.c.toClient += socket.bytesWritten;
      clients?.close(remote, socket, socket.bytesRead, socket.bytesWritten);
    });

    const reader = new SocketReader(socket);
    const handshakeTimer = setTimeout(() => socket.destroy(), 15_000);
    try {
      if (!(await this.negotiate(reader, remote))) {
        socket.end();
        return;
      }
      const target = await this.readRequest(reader);
      if (!target) return;
      let remoteSocket: net.Socket;
      const abort = new AbortController();
      socket.once("close", () => abort.abort());
      try {
        remoteSocket = await this.opts.dialer.dial(target.host, target.port, abort.signal);
      } catch (err) {
        if (err instanceof DialError) {
          if (err.code === "BLOCKED") this.c.refused++;
          else if (err.code === "UPSTREAM" || err.code === "UPSTREAM_AUTH") this.c.failedUpstream++;
        }
        reader.write(Buffer.from([5, replyFor(err), 0, 1, 0, 0, 0, 0, 0, 0]));
        socket.end();
        return;
      }
      clearTimeout(handshakeTimer);
      if (socket.destroyed) {
        remoteSocket.destroy();
        return;
      }
      reader.write(Buffer.from([5, REPLY.ok, 0, 1, 0, 0, 0, 0, 0, 0]));
      const released = reader.release();
      remoteSocket.on("error", () => socket.destroy());
      remoteSocket.setTimeout(this.opts.idleTimeoutMs ?? 120_000, () => remoteSocket.destroy());
      remoteSocket.pipe(released);
      released.pipe(remoteSocket);
      socket.once("close", () => remoteSocket.destroy());
      remoteSocket.once("close", () => socket.destroy());
    } catch {
      socket.destroy();
    } finally {
      clearTimeout(handshakeTimer);
    }
  }

  /** Returns false when the client was refused. */
  private async negotiate(reader: SocketReader, remote: string): Promise<boolean> {
    const head = await reader.readExactly(2);
    if (head[0] !== 5) return false;
    const methods = [...(await reader.readExactly(head[1] ?? 0))];
    const { access, clients } = this.opts;
    if (!access) {
      if (!methods.includes(0x00)) {
        reader.write(Buffer.from([5, 0xff]));
        return false;
      }
      reader.write(Buffer.from([5, 0x00]));
      return true;
    }
    // An approved device needs no password; everyone else must use username/password.
    const noPassword = access.authorize(remote, undefined);
    if (noPassword.ok && methods.includes(0x00)) {
      clients?.mark(remote, { authenticated: noPassword.authenticated, approved: noPassword.approved });
      reader.write(Buffer.from([5, 0x00]));
      return true;
    }
    if (!methods.includes(0x02)) {
      this.c.authFailures++;
      reader.write(Buffer.from([5, 0xff]));
      return false;
    }
    reader.write(Buffer.from([5, 0x02]));
    const v = await reader.readExactly(2);
    const user = (await reader.readExactly(v[1] ?? 0)).toString("utf8");
    const plen = (await reader.readExactly(1))[0] ?? 0;
    const pass = (await reader.readExactly(plen)).toString("utf8");
    const header = "Basic " + Buffer.from(`${user}:${pass}`).toString("base64");
    const d = access.authorize(remote, header);
    if (!d.ok) {
      this.c.authFailures++;
      reader.write(Buffer.from([1, 1]));
      return false;
    }
    clients?.mark(remote, { authenticated: d.authenticated, approved: d.approved });
    reader.write(Buffer.from([1, 0]));
    return true;
  }

  private async readRequest(reader: SocketReader): Promise<{ host: string; port: number } | null> {
    const h = await reader.readExactly(4);
    if (h[0] !== 5) return null;
    const fail = (code: number) => {
      reader.write(Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0]));
      return null;
    };
    if (h[1] !== 1) return fail(REPLY.cmdUnsupported);
    let host: string;
    switch (h[3]) {
      case 1:
        host = [...(await reader.readExactly(4))].join(".");
        break;
      case 4:
        host = ipv6String(await reader.readExactly(16));
        break;
      case 3: {
        const len = (await reader.readExactly(1))[0] ?? 0;
        host = (await reader.readExactly(len)).toString("ascii");
        if (!host) return fail(REPLY.general);
        break;
      }
      default:
        return fail(REPLY.atypUnsupported);
    }
    const port = (await reader.readExactly(2)).readUInt16BE(0);
    if (port === 0) return fail(REPLY.general);
    if (isIP(host) === 6) host = `[${host}]`;
    return { host, port };
  }
}

function listen(server: net.Server, host: string, port: number): Promise<number> {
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
