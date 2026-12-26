import { randomBytes, timingSafeEqual } from "node:crypto";
import { ipInSubnet, isPrivateIPv4 } from "../network/interfaces.js";
import type { ClientRegistry } from "../proxy/clients.js";
import type { AccessControl, AuthDecision } from "../proxy/engine.js";

export interface Credentials {
  username: string;
  password: string;
}

export function generateCredentials(): Credentials {
  return { username: `sp-${randomBytes(3).toString("hex")}`, password: randomBytes(18).toString("base64url") };
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const MAX_FAILURES = 10;
const WINDOW_MS = 60_000;
const BLOCK_MS = 5 * 60_000;

export interface AccessOptions {
  /** Interface address and prefix: clients outside this subnet are dropped. */
  subnet: { address: string; prefix: number };
  credentials: Credentials;
  /** One device that may connect without a password. Never a network. */
  approvedIp: string | null;
  registry: ClientRegistry;
  now?: () => number;
  /** Defaults to RFC 1918. Tests widen it to simulate LAN clients on loopback aliases. */
  isPrivate?: (ip: string) => boolean;
}

/** Who may use a shared proxy: same private subnet only, password or one approved IP, with brute-force lockout. */
export class SharingAccess implements AccessControl {
  private readonly failures = new Map<string, number[]>();
  private readonly blockedUntil = new Map<string, number>();
  private readonly now: () => number;

  constructor(private readonly o: AccessOptions) {
    this.now = o.now ?? Date.now;
  }

  allowConnection(remote: string): boolean {
    if (!(this.o.isPrivate ?? isPrivateIPv4)(remote) || !ipInSubnet(remote, this.o.subnet.address, this.o.subnet.prefix)) return false;
    if (remote === this.o.subnet.address) return false;
    if (this.o.registry.isRevoked(remote)) return false;
    return (this.blockedUntil.get(remote) ?? 0) <= this.now();
  }

  authorize(remote: string, header: string | undefined): AuthDecision {
    if (!this.allowConnection(remote)) return { ok: false };
    if (this.o.approvedIp && remote === this.o.approvedIp) return { ok: true, authenticated: false, approved: true };
    const m = /^Basic ([A-Za-z0-9+/=]+)$/.exec(header ?? "");
    if (m?.[1]) {
      const decoded = Buffer.from(m[1], "base64").toString("utf8");
      const i = decoded.indexOf(":");
      if (i > 0 && safeEqual(decoded.slice(0, i), this.o.credentials.username) && safeEqual(decoded.slice(i + 1), this.o.credentials.password)) {
        return { ok: true, authenticated: true, approved: false };
      }
      this.recordFailure(remote);
    }
    return { ok: false };
  }

  private recordFailure(remote: string): void {
    const t = this.now();
    const recent = (this.failures.get(remote) ?? []).filter((x) => x > t - WINDOW_MS);
    recent.push(t);
    this.failures.set(remote, recent);
    if (recent.length >= MAX_FAILURES) this.blockedUntil.set(remote, t + BLOCK_MS);
  }
}
