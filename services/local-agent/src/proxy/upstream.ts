import type net from "node:net";
import { isIP } from "node:net";
import { bareHost, blockedError, connectTcp, DialError, strictPolicy, type AddressPolicy, type Dialer } from "./dialer.js";

export interface UpstreamConfig {
  type: "http" | "socks5";
  host: string;
  port: number;
  username?: string;
  password?: string;
}

export interface UpstreamOptions {
  policy?: AddressPolicy;
  connectTimeoutMs?: number;
  handshakeTimeoutMs?: number;
}

const unreachable = () =>
  new DialError("UPSTREAM", 502, "The upstream proxy is unreachable. Smart Proxy will not connect directly instead.");

/** Buffers socket data so a handshake can read exact byte counts. */
export class SocketReader {
  private buf = Buffer.alloc(0);
  private waiter: (() => void) | null = null;
  private error: Error | null = null;
  private ended = false;

  constructor(private readonly socket: net.Socket) {
    socket.on("data", this.onData);
    socket.once("error", this.onError);
    socket.once("close", this.onClose);
  }

  private onData = (chunk: Buffer) => {
    this.buf = Buffer.concat([this.buf, chunk]);
    this.waiter?.();
  };
  private onError = (err: Error) => {
    this.error = err;
    this.waiter?.();
  };
  private onClose = () => {
    this.ended = true;
    this.waiter?.();
  };

  private async until(ready: () => boolean): Promise<void> {
    while (!ready()) {
      if (this.error || this.ended) throw this.error ?? new Error("connection closed");
      await new Promise<void>((resolve) => {
        this.waiter = resolve;
      });
      this.waiter = null;
    }
  }

  write(data: Buffer | string): void {
    this.socket.write(data);
  }

  async readExactly(n: number): Promise<Buffer> {
    await this.until(() => this.buf.length >= n);
    const out = this.buf.subarray(0, n);
    this.buf = this.buf.subarray(n);
    return out;
  }

  /** Reads through the blank line ending an HTTP header block. */
  async readHeaderBlock(limit = 8192): Promise<string> {
    await this.until(() => this.buf.includes("\r\n\r\n") || this.buf.length > limit);
    const end = this.buf.indexOf("\r\n\r\n");
    if (end < 0) throw new Error("oversized response");
    const head = this.buf.subarray(0, end).toString("latin1");
    this.buf = this.buf.subarray(end + 4);
    return head;
  }

  /** Stops buffering and hands back the socket; any bytes read ahead are pushed back. */
  release(): net.Socket {
    this.socket.removeListener("data", this.onData);
    this.socket.removeListener("error", this.onError);
    this.socket.removeListener("close", this.onClose);
    if (this.buf.length > 0) this.socket.unshift(this.buf);
    return this.socket;
  }
}

async function withHandshakeTimeout<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("handshake timeout"), { code: "ETIMEDOUT" })), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

abstract class UpstreamDialer implements Dialer {
  abstract readonly kind: "http-upstream" | "socks5-upstream";
  protected readonly policy: AddressPolicy;
  protected readonly connectTimeoutMs: number;
  protected readonly handshakeTimeoutMs: number;

  constructor(
    protected readonly config: UpstreamConfig,
    opts: UpstreamOptions = {},
  ) {
    this.policy = opts.policy ?? strictPolicy;
    this.connectTimeoutMs = opts.connectTimeoutMs ?? 10_000;
    this.handshakeTimeoutMs = opts.handshakeTimeoutMs ?? 10_000;
  }

  protected abstract handshake(reader: SocketReader, host: string, port: number): Promise<void>;

  async dial(host: string, port: number, signal?: AbortSignal): Promise<net.Socket> {
    // Local names and private IP literals are refused even though the upstream would resolve the name.
    const verdict = this.policy.checkName(host);
    if (!verdict.ok) throw blockedError(verdict);
    let socket: net.Socket;
    try {
      socket = await connectTcp(this.config.host, this.config.port, this.connectTimeoutMs, signal);
    } catch (err) {
      if (err instanceof DialError) throw err;
      throw unreachable();
    }
    const reader = new SocketReader(socket);
    try {
      await withHandshakeTimeout(this.handshakeTimeoutMs, this.handshake(reader, bareHost(host), port));
      return reader.release();
    } catch (err) {
      socket.destroy();
      if (err instanceof DialError) throw err;
      throw unreachable();
    }
  }
}

export class HttpUpstreamDialer extends UpstreamDialer {
  readonly kind = "http-upstream" as const;

  protected async handshake(reader: SocketReader, host: string, port: number): Promise<void> {
    const authority = isIP(host) === 6 ? `[${host}]:${port}` : `${host}:${port}`;
    let request = `CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n`;
    if (this.config.username !== undefined) {
      const token = Buffer.from(`${this.config.username}:${this.config.password ?? ""}`).toString("base64");
      request += `Proxy-Authorization: Basic ${token}\r\n`;
    }
    request += "\r\n";
    reader.write(request);
    const head = await reader.readHeaderBlock();
    const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(head)?.[1]);
    if (status === 200) return;
    if (status === 407) throw new DialError("UPSTREAM_AUTH", 502, "The upstream proxy rejected the username or password.");
    throw new DialError("UPSTREAM", 502, `The upstream proxy refused the connection (HTTP ${status || "error"}).`);
  }
}

const SOCKS_REPLY: Record<number, string> = {
  1: "general failure",
  2: "connection not allowed by ruleset",
  3: "network unreachable",
  4: "host unreachable",
  5: "connection refused",
  6: "TTL expired",
  7: "command not supported",
  8: "address type not supported",
};

export class Socks5Dialer extends UpstreamDialer {
  readonly kind = "socks5-upstream" as const;

  protected async handshake(reader: SocketReader, host: string, port: number): Promise<void> {
    const hasAuth = this.config.username !== undefined;
    reader.write(hasAuth ? Buffer.from([5, 2, 0x00, 0x02]) : Buffer.from([5, 1, 0x00]));
    const choice = await reader.readExactly(2);
    if (choice[0] !== 5) throw new DialError("UPSTREAM", 502, "The upstream is not a SOCKS5 proxy.");
    if (choice[1] === 0xff) {
      throw new DialError("UPSTREAM_AUTH", 502, "The upstream SOCKS5 proxy accepts none of our login methods.");
    }
    if (choice[1] === 0x02) {
      if (!hasAuth) throw new DialError("UPSTREAM_AUTH", 502, "The upstream SOCKS5 proxy requires a username and password.");
      const user = Buffer.from(this.config.username ?? "");
      const pass = Buffer.from(this.config.password ?? "");
      if (user.length > 255 || pass.length > 255) throw new DialError("UPSTREAM_AUTH", 502, "Username or password too long for SOCKS5.");
      reader.write(Buffer.concat([Buffer.from([1, user.length]), user, Buffer.from([pass.length]), pass]));
      const result = await reader.readExactly(2);
      if (result[1] !== 0) throw new DialError("UPSTREAM_AUTH", 502, "The upstream proxy rejected the username or password.");
    } else if (choice[1] !== 0x00) {
      throw new DialError("UPSTREAM", 502, "The upstream SOCKS5 proxy chose an unsupported login method.");
    }

    const family = isIP(host);
    let address: Buffer;
    let atyp: number;
    if (family === 4) {
      atyp = 1;
      address = Buffer.from(host.split(".").map(Number));
    } else if (family === 6) {
      atyp = 4;
      address = ipv6ToBuffer(host);
    } else {
      atyp = 3;
      const name = Buffer.from(host, "ascii");
      if (name.length === 0 || name.length > 255) throw new DialError("BLOCKED", 400, "Invalid destination name.");
      address = Buffer.concat([Buffer.from([name.length]), name]);
    }
    const portBytes = Buffer.alloc(2);
    portBytes.writeUInt16BE(port);
    reader.write(Buffer.concat([Buffer.from([5, 1, 0, atyp]), address, portBytes]));

    const reply = await reader.readExactly(4);
    if (reply[0] !== 5) throw new DialError("UPSTREAM", 502, "Bad reply from the upstream SOCKS5 proxy.");
    if (reply[1] !== 0) {
      throw new DialError("UPSTREAM", 502, `The upstream SOCKS5 proxy could not connect (${SOCKS_REPLY[reply[1] ?? 1] ?? "error"}).`);
    }
    const bound = reply[3] === 1 ? 4 : reply[3] === 4 ? 16 : reply[3] === 3 ? (await reader.readExactly(1))[0] ?? 0 : 0;
    await reader.readExactly(bound + 2);
  }
}

function ipv6ToBuffer(ip: string): Buffer {
  const [head = "", tail] = ip.split("::");
  const toGroups = (s: string) => (s === "" ? [] : s.split(":"));
  const headGroups = toGroups(head);
  const tailGroups = tail === undefined ? [] : toGroups(tail);
  const missing = 8 - headGroups.length - tailGroups.length;
  const groups = tail === undefined ? headGroups : [...headGroups, ...Array<string>(missing).fill("0"), ...tailGroups];
  const out = Buffer.alloc(16);
  groups.forEach((g, i) => out.writeUInt16BE(parseInt(g, 16), i * 2));
  return out;
}

export function createUpstreamDialer(config: UpstreamConfig, opts?: UpstreamOptions): Dialer {
  return config.type === "socks5" ? new Socks5Dialer(config, opts) : new HttpUpstreamDialer(config, opts);
}
