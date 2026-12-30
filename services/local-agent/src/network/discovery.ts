import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import vm from "node:vm";
import { promisify } from "node:util";
import type { Dialer } from "../proxy/dialer.js";
import { createUpstreamDialer, type UpstreamConfig } from "../proxy/upstream.js";
import { ipInSubnet, isValidIPv4 } from "./interfaces.js";

const execFileAsync = promisify(execFile);

export interface DiscoveredProxyHop {
  type: "http" | "socks5";
  host: string;
  port: number;
}

export interface DiscoveryResult {
  found: true;
  source: string;
  pacUrl: string;
  pacScript: string;
  sampleProxies: DiscoveredProxyHop[];
}

export interface DiscoveryNotFound {
  found: false;
  code: "NO_PROXY_ADVERTISED" | "UNSAFE_PROXY_CONFIG" | "PAC_FETCH_FAILED";
  message: string;
}

export type DiscoveryOutcome = DiscoveryResult | DiscoveryNotFound;

function isLoopbackOrInvalidHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  if (!h || h === "localhost" || h === "::1" || h === "0.0.0.0") return true;
  if (isValidIPv4(h) && ipInSubnet(h, "127.0.0.0", 8)) return true;
  return false;
}

/**
 * Parse a PAC FindProxyForURL return string into validated proxy hops.
 * Ignores DIRECT fallback when a proxy is specified; rejects loopback/unsafe hosts.
 */
export function parsePacResult(result: string): DiscoveredProxyHop[] {
  const hops: DiscoveredProxyHop[] = [];
  for (const rawPart of result.split(";")) {
    const part = rawPart.trim();
    if (!part || /^DIRECT$/i.test(part)) continue;
    const m = /^(PROXY|HTTPS|SOCKS|SOCKS5)\s+([^\s:]+):(\d+)$/i.exec(part);
    if (!m) continue;
    const kind = m[1]!.toUpperCase();
    const host = m[2]!;
    const port = Number(m[3]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
    if (isLoopbackOrInvalidHost(host)) continue;
    hops.push({
      type: kind === "SOCKS" || kind === "SOCKS5" ? "socks5" : "http",
      host,
      port,
    });
  }
  return hops;
}

function shExpMatch(str: string, shexp: string): boolean {
  const escaped = shexp
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`).test(str);
}

/** Evaluate a PAC script's FindProxyForURL(url, host) in an isolated VM context. */
export function evaluatePac(pacScript: string, url: string, host: string): string {
  const sandbox: Record<string, unknown> = {
    isPlainHostName: (h: string) => !h.includes("."),
    dnsDomainIs: (h: string, d: string) => h.toLowerCase().endsWith(d.toLowerCase()),
    localHostOrDomainIs: (h: string, hostdom: string) => h === hostdom || hostdom.startsWith(`${h}.`),
    isResolvable: () => true,
    isInNet: (ip: string, pattern: string, mask: string) => {
      if (!isValidIPv4(ip) || !isValidIPv4(pattern) || !isValidIPv4(mask)) return false;
      const toInt = (s: string) => s.split(".").reduce((acc, n) => ((acc << 8) | Number(n)) >>> 0, 0);
      return (toInt(ip) & toInt(mask)) === (toInt(pattern) & toInt(mask));
    },
    dnsResolve: (h: string) => (isValidIPv4(h) ? h : "127.0.0.1"),
    myIpAddress: () => "127.0.0.1",
    dnsDomainLevels: (h: string) => (h.match(/\./g) ?? []).length,
    shExpMatch,
    weekdayRange: () => true,
    dateRange: () => true,
    timeRange: () => true,
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(pacScript, ctx, { timeout: 200 });
  const fn = (ctx as Record<string, unknown>).FindProxyForURL;
  if (typeof fn !== "function") {
    throw new Error("PAC script does not define FindProxyForURL");
  }
  const res = (fn as (u: string, h: string) => unknown)(url, host);
  return typeof res === "string" ? res : "";
}

async function fetchText(url: string, timeoutMs = 2500): Promise<string | null> {
  return new Promise((resolve) => {
    const client = url.startsWith("https://") ? https : http;
    const req = client.get(url, { timeout: timeoutMs }, (res) => {
      if ((res.statusCode ?? 0) < 200 || (res.statusCode ?? 0) >= 300) {
        res.resume();
        resolve(null);
        return;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      res.on("data", (c: Buffer) => {
        total += c.length;
        if (total > 256 * 1024) {
          req.destroy();
          resolve(null);
          return;
        }
        chunks.push(c);
      });
      res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    });
    req.on("timeout", () => {
      req.destroy();
      resolve(null);
    });
    req.on("error", () => resolve(null));
  });
}

async function getWpadCandidates(): Promise<Array<{ source: string; url: string }>> {
  const candidates: Array<{ source: string; url: string }> = [];
  if (process.platform === "linux") {
    try {
      const { stdout } = await execFileAsync("nmcli", ["-t", "-f", "DHCP4.OPTION", "dev", "show"], { timeout: 1500 });
      for (const line of stdout.split("\n")) {
        const m = /wpad\s*=\s*(https?:\/\/\S+)/i.exec(line);
        if (m?.[1]) candidates.push({ source: "DHCP WPAD (option 252)", url: m[1].trim() });
      }
    } catch {
      // nmcli not available or no DHCP WPAD option
    }
    try {
      const resolv = readFileSync("/etc/resolv.conf", "utf8");
      for (const line of resolv.split("\n")) {
        const m = /^(?:search|domain)\s+(\S+)/.exec(line.trim());
        if (m?.[1] && !m[1].endsWith(".local")) {
          candidates.push({ source: `DNS WPAD (${m[1]})`, url: `http://wpad.${m[1]}/wpad.dat` });
        }
      }
    } catch {
      // ignore
    }
  }
  candidates.push({ source: "WPAD (http://wpad/wpad.dat)", url: "http://wpad/wpad.dat" });
  return candidates;
}

export async function discoverNetworkProxy(explicitPacUrl?: string): Promise<DiscoveryOutcome> {
  const candidates = explicitPacUrl
    ? [{ source: `PAC URL (${explicitPacUrl})`, url: explicitPacUrl }]
    : await getWpadCandidates();

  for (const c of candidates) {
    const script = await fetchText(c.url);
    if (!script || !script.includes("FindProxyForURL")) continue;
    try {
      const raw = evaluatePac(script, "https://example.com/", "example.com");
      const hops = parsePacResult(raw);
      if (hops.length === 0) {
        return {
          found: false,
          code: "UNSAFE_PROXY_CONFIG",
          message: `PAC script at ${c.url} did not return a valid non-loopback proxy.`,
        };
      }
      return {
        found: true,
        source: c.source,
        pacUrl: c.url,
        pacScript: script,
        sampleProxies: hops,
      };
    } catch {
      return {
        found: false,
        code: "UNSAFE_PROXY_CONFIG",
        message: `PAC script at ${c.url} failed validation.`,
      };
    }
  }

  return {
    found: false,
    code: "NO_PROXY_ADVERTISED",
    message: "No network proxy (WPAD/PAC) was advertised by the connected network.",
  };
}

/**
 * Create a per-URL Dialer backed by a discovered PAC script.
 * Never silently falls back to direct access if the PAC-selected proxy fails.
 */
export function createPacDialer(pacScript: string): Dialer {
  const dialerCache = new Map<string, Dialer>();
  return {
    kind: "http-upstream",
    async dial(host: string, port: number, signal: AbortSignal): Promise<net.Socket> {
      const scheme = port === 80 ? "http" : "https";
      const url = `${scheme}://${host}:${port}/`;
      const raw = evaluatePac(pacScript, url, host);
      const hops = parsePacResult(raw);
      if (hops.length === 0) {
        throw new Error(`PAC returned no usable proxy for ${host}:${port} (direct fallback is disabled)`);
      }
      const hop = hops[0]!;
      const key = `${hop.type}:${hop.host}:${hop.port}`;
      let d = dialerCache.get(key);
      if (!d) {
        const cfg: UpstreamConfig = { type: hop.type, host: hop.host, port: hop.port };
        d = createUpstreamDialer(cfg);
        dialerCache.set(key, d);
      }
      return d.dial(host, port, signal);
    },
  };
}
