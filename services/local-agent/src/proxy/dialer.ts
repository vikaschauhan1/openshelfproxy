import net, { isIP } from "node:net";
import { checkTargetName, isBlockedAddress, type TargetVerdict } from "./address-guard.js";
import type { Resolver } from "../dns/doh-resolver.js";
import { DnsError } from "../dns/doh-resolver.js";

export type DialErrorCode = "BLOCKED" | "DNS" | "UPSTREAM" | "UPSTREAM_AUTH" | "TIMEOUT" | "CONNECT";

export class DialError extends Error {
  constructor(
    public readonly code: DialErrorCode,
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "DialError";
  }
}

export interface Dialer {
  readonly kind: "direct" | "http-upstream" | "socks5-upstream";
  /** Opens a TCP connection to the destination, through the upstream if one is configured. */
  dial(host: string, port: number, signal?: AbortSignal): Promise<net.Socket>;
}

export interface AddressPolicy {
  checkName(host: string): TargetVerdict;
  isBlockedAddress(ip: string): boolean;
}

export const strictPolicy: AddressPolicy = { checkName: checkTargetName, isBlockedAddress };

export interface DialerOptions {
  policy?: AddressPolicy;
  connectTimeoutMs?: number;
}

export function bareHost(host: string): string {
  return host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
}

/** Opens a TCP socket with a connect timeout and abort support. */
export function connectTcp(host: string, port: number, timeoutMs: number, signal?: AbortSignal): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DialError("CONNECT", 499, "Client went away."));
    const socket = net.connect({ host, port, noDelay: true });
    const cleanup = () => {
      socket.removeListener("connect", onConnect);
      socket.removeListener("error", onError);
      signal?.removeEventListener("abort", onAbort);
      socket.setTimeout(0);
    };
    const onConnect = () => {
      cleanup();
      resolve(socket);
    };
    const onError = (err: NodeJS.ErrnoException) => {
      cleanup();
      socket.destroy();
      reject(Object.assign(new Error(err.message), { code: err.code }));
    };
    const onAbort = () => {
      cleanup();
      socket.destroy();
      reject(new DialError("CONNECT", 499, "Client went away."));
    };
    socket.setTimeout(timeoutMs, () => {
      cleanup();
      socket.destroy();
      reject(Object.assign(new Error("connect timeout"), { code: "ETIMEDOUT" }));
    });
    socket.once("connect", onConnect);
    socket.once("error", onError);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function refusal(verdict: TargetVerdict): DialError {
  return new DialError("BLOCKED", 403, verdict.ok ? "Refused." : `Refused by Smart Proxy: ${verdict.reason}.`);
}

/** Resolves with DoH, refuses blocked addresses, and connects to the exact address that was checked. */
export class DirectDialer implements Dialer {
  readonly kind = "direct" as const;
  private readonly policy: AddressPolicy;
  private readonly timeoutMs: number;

  constructor(
    private readonly resolver: Resolver,
    opts: DialerOptions = {},
  ) {
    this.policy = opts.policy ?? strictPolicy;
    this.timeoutMs = opts.connectTimeoutMs ?? 10_000;
  }

  async dial(host: string, port: number, signal?: AbortSignal): Promise<net.Socket> {
    const verdict = this.policy.checkName(host);
    if (!verdict.ok) throw refusal(verdict);
    const bare = bareHost(host);
    let addresses: string[];
    if (isIP(bare)) {
      addresses = [bare];
    } else {
      try {
        addresses = await this.resolver.resolve(bare);
      } catch (err) {
        if (err instanceof DnsError) throw new DialError("DNS", 502, err.message);
        throw new DialError("DNS", 502, "Could not look up the site name.");
      }
    }
    if (addresses.some((a) => this.policy.isBlockedAddress(a))) {
      throw refusal({ ok: false, reason: "the name resolves to a local or private address" });
    }
    let lastCode = "";
    for (const address of addresses.slice(0, 4)) {
      try {
        return await connectTcp(address, port, this.timeoutMs, signal);
      } catch (err) {
        if (err instanceof DialError) throw err;
        lastCode = (err as NodeJS.ErrnoException).code ?? "";
      }
    }
    if (lastCode === "ETIMEDOUT") throw new DialError("TIMEOUT", 504, "The site did not answer in time.");
    throw new DialError("CONNECT", 502, "Could not connect to the site.");
  }
}

export { refusal as blockedError };
