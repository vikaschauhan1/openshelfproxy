import dns from "node:dns/promises";
import { isIP } from "node:net";
import { decodeResponse, encodeQuery, type RecordType } from "./wire.js";

export type DnsErrorCode = "NXDOMAIN" | "NO_ADDRESS" | "DNS_UNAVAILABLE";

export class DnsError extends Error {
  constructor(
    public readonly code: DnsErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "DnsError";
  }
}

export interface Resolver {
  /** Returns IPv4 addresses first, then IPv6. Throws DnsError. */
  resolve(host: string): Promise<string[]>;
}

export interface DohOptions {
  /** Tried in order. Use IP-literal URLs so no bootstrap lookup is needed. */
  endpoints: string[];
  /** A function so the setting can change while the agent runs. */
  allowSystemDnsFallback?: boolean | (() => boolean);
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  systemLookup?: (host: string) => Promise<string[]>;
}

export const DEFAULT_DOH_ENDPOINTS = ["https://1.1.1.1/dns-query", "https://8.8.8.8/dns-query"];

const MIN_TTL = 30;
const MAX_TTL = 3600;
const NEGATIVE_TTL = 30;
const MAX_ENTRIES = 2000;

interface CacheEntry {
  addresses: string[];
  error?: DnsError;
  expires: number;
}

/** DNS over HTTPS (RFC 8484, POST, wire format) with TTL cache, in-flight de-duplication and endpoint fallback. */
export class DohResolver implements Resolver {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inflight = new Map<string, Promise<string[]>>();
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly timeoutMs: number;
  readonly stats = { queries: 0, cacheHits: 0, failures: 0 };

  constructor(private readonly opts: DohOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
    this.timeoutMs = opts.timeoutMs ?? 5000;
  }

  async resolve(host: string): Promise<string[]> {
    const name = host.toLowerCase().replace(/\.$/, "");
    if (isIP(name)) return [name];
    const hit = this.cache.get(name);
    if (hit && hit.expires > this.now()) {
      this.stats.cacheHits++;
      if (hit.error) throw hit.error;
      return hit.addresses;
    }
    let pending = this.inflight.get(name);
    if (!pending) {
      pending = this.lookup(name).finally(() => this.inflight.delete(name));
      this.inflight.set(name, pending);
    }
    return pending;
  }

  private remember(name: string, entry: CacheEntry): void {
    if (this.cache.size >= MAX_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(name, entry);
  }

  private async lookup(name: string): Promise<string[]> {
    for (const endpoint of this.opts.endpoints) {
      try {
        const result = await this.queryEndpoint(endpoint, name);
        if (result.rcode === 3) {
          const error = new DnsError("NXDOMAIN", "The site name does not exist.");
          this.remember(name, { addresses: [], error, expires: this.now() + NEGATIVE_TTL * 1000 });
          throw error;
        }
        if (result.addresses.length === 0) {
          const error = new DnsError("NO_ADDRESS", "The site name has no IP address.");
          this.remember(name, { addresses: [], error, expires: this.now() + NEGATIVE_TTL * 1000 });
          throw error;
        }
        const ttl = Math.min(MAX_TTL, Math.max(MIN_TTL, result.ttl ?? MIN_TTL));
        this.remember(name, { addresses: result.addresses, expires: this.now() + ttl * 1000 });
        return result.addresses;
      } catch (err) {
        if (err instanceof DnsError) throw err;
        this.stats.failures++;
      }
    }
    const fb = this.opts.allowSystemDnsFallback;
    if (typeof fb === "function" ? fb() : fb) {
      const lookup = this.opts.systemLookup ?? systemLookup;
      try {
        const addresses = await lookup(name);
        if (addresses.length > 0) return addresses;
      } catch {
        // fall through to the unavailable error
      }
    }
    throw new DnsError("DNS_UNAVAILABLE", "Both DNS over HTTPS resolvers failed. Check your internet connection.");
  }

  private async queryEndpoint(endpoint: string, name: string) {
    const types: RecordType[] = ["A", "AAAA"];
    const results = await Promise.allSettled(types.map((t) => this.queryOne(endpoint, name, t)));
    const ok = results.filter((r): r is PromiseFulfilledResult<ReturnType<typeof decodeResponse>> => r.status === "fulfilled");
    if (ok.length === 0) throw new Error("resolver unreachable");
    const rcode = ok.some((r) => r.value.rcode === 0) ? 0 : ok[0]!.value.rcode;
    if (rcode !== 0 && rcode !== 3) throw new Error(`resolver returned rcode ${rcode}`);
    const a = ok.flatMap((r) => r.value.addresses).sort((x, y) => (isIP(x) === 4 ? 0 : 1) - (isIP(y) === 4 ? 0 : 1));
    const ttls = ok.map((r) => r.value.ttl).filter((t): t is number => t !== null);
    return { rcode, addresses: a, ttl: ttls.length ? Math.min(...ttls) : null };
  }

  private async queryOne(endpoint: string, name: string, type: RecordType) {
    this.stats.queries++;
    const res = await this.fetchImpl(endpoint, {
      method: "POST",
      headers: { "content-type": "application/dns-message", accept: "application/dns-message" },
      body: new Uint8Array(encodeQuery(name, type)),
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: "error",
    });
    if (!res.ok) throw new Error(`resolver HTTP ${res.status}`);
    return decodeResponse(Buffer.from(await res.arrayBuffer()));
  }
}

async function systemLookup(host: string): Promise<string[]> {
  const found = await dns.lookup(host, { all: true, verbatim: false });
  return found.map((f) => f.address);
}
