import { execFile } from "node:child_process";
import type {
  AdapterCapabilities,
  PlannedChange,
  ProxyEndpoint,
  SettingValue,
  SystemProxyAdapter,
} from "../types.js";

export type NetworksetupRunner = (args: string[]) => Promise<string>;

export function execNetworksetup(): NetworksetupRunner {
  return (args) =>
    new Promise((resolve, reject) => {
      // Fixed executable, argument array, no shell.
      execFile("/usr/sbin/networksetup", args, { timeout: 15000, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) reject(new Error(`networksetup ${args[0]} failed: ${stderr.trim() || err.message}`));
        else resolve(stdout.trim());
      });
    });
}

export const REQUIRED_BYPASS = [
  "localhost",
  "127.0.0.1/8",
  "::1",
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "169.254.0.0/16",
  "*.local",
];

/** Keys per network service. schema = service name. */
const KEYS = ["bypass", "autoproxyurl", "webproxy", "securewebproxy"] as const;

/**
 * Canonical values:
 *  webproxy / securewebproxy: "<0|1>|<host>|<port>"
 *  autoproxyurl:              "<0|1>|<url>"   (url empty when none)
 *  bypass:                    JSON array of domains
 */
export function parseProxyState(out: string): string {
  const get = (name: string) => new RegExp(`^${name}:[ \\t]*(.*)$`, "mi").exec(out)?.[1]?.trim() ?? "";
  if (!/^Enabled:/mi.test(out)) throw new Error("Unrecognised networksetup output");
  const enabled = /^yes|^1$/i.test(get("Enabled")) ? 1 : 0;
  return `${enabled}|${get("Server")}|${get("Port") || "0"}`;
}

export function parseAutoProxy(out: string): string {
  if (!/^Enabled:/mi.test(out)) throw new Error("Unrecognised networksetup output");
  const url = /^URL:[ \t]*(.*)$/mi.exec(out)?.[1]?.trim() ?? "";
  const enabled = /^Enabled:\s*(yes|1)/mi.test(out) ? 1 : 0;
  return `${enabled}|${url === "(null)" ? "" : url}`;
}

export function parseBypass(out: string): string[] {
  if (/aren't any bypass domains/i.test(out)) return [];
  return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

export function parseServices(out: string): string[] {
  return out
    .split(/\r?\n/)
    .slice(1) // first line is the "asterisk denotes disabled" notice
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith("*"));
}

const id = (s: { schema: string; key: string }) => `${s.schema} ${s.key}`;

export class MacProxyAdapter implements SystemProxyAdapter {
  readonly id = "macos";

  constructor(private readonly run: NetworksetupRunner = execNetworksetup()) {}

  private services(): Promise<string[]> {
    return this.run(["-listallnetworkservices"]).then(parseServices);
  }

  async capabilities(): Promise<AdapterCapabilities> {
    const base = { id: this.id, desktop: "macos", locked: [] as string[] };
    try {
      const services = await this.services();
      if (services.length === 0) return { ...base, supported: false, reason: "No enabled network services were found." };
    } catch (err) {
      return { ...base, supported: false, reason: `The networksetup tool is not usable: ${(err as Error).message}` };
    }
    return { ...base, supported: true };
  }

  async snapshot(): Promise<SettingValue[]> {
    const keys: { schema: string; key: string }[] = [];
    for (const service of await this.services()) for (const key of KEYS) keys.push({ schema: service, key });
    return this.read(keys);
  }

  plan(snapshot: SettingValue[], endpoint: ProxyEndpoint): PlannedChange[] {
    const current = new Map(snapshot.map((s) => [id(s), s.value]));
    const services = [...new Set(snapshot.map((s) => s.schema))];
    const changes: PlannedChange[] = [];
    for (const schema of services) {
      const existing = parseBypassValue(current.get(id({ schema, key: "bypass" })) ?? "[]");
      const lower = new Set(existing.map((e) => e.toLowerCase()));
      const merged = [...existing, ...REQUIRED_BYPASS.filter((h) => !lower.has(h.toLowerCase()))];
      const pac = current.get(id({ schema, key: "autoproxyurl" }));
      const desired: [string, string | undefined][] = [
        ["bypass", JSON.stringify(merged)],
        // Keep the PAC URL but turn it off so restore can bring it back.
        ["autoproxyurl", pac === undefined ? undefined : `0|${pac.split("|").slice(1).join("|")}`],
        ["webproxy", `1|${endpoint.host}|${endpoint.port}`],
        ["securewebproxy", `1|${endpoint.host}|${endpoint.port}`],
      ];
      for (const [key, to] of desired) {
        const from = current.get(id({ schema, key }));
        if (from === undefined || to === undefined) continue;
        if (!this.matches({ schema, key, value: from }, to)) changes.push({ schema, key, from, to });
      }
    }
    return changes;
  }

  async apply(changes: PlannedChange[]): Promise<void> {
    await this.write(changes.map((c) => ({ schema: c.schema, key: c.key, value: c.to })));
  }

  async read(keys: { schema: string; key: string }[]): Promise<SettingValue[]> {
    const out: SettingValue[] = [];
    for (const k of keys) {
      let value: string;
      switch (k.key) {
        case "webproxy":
          value = parseProxyState(await this.run(["-getwebproxy", k.schema]));
          break;
        case "securewebproxy":
          value = parseProxyState(await this.run(["-getsecurewebproxy", k.schema]));
          break;
        case "autoproxyurl":
          value = parseAutoProxy(await this.run(["-getautoproxyurl", k.schema]));
          break;
        case "bypass":
          value = JSON.stringify(parseBypass(await this.run(["-getproxybypassdomains", k.schema])));
          break;
        default:
          throw new Error(`Unknown macOS proxy key ${k.key}`);
      }
      out.push({ ...k, value });
    }
    return out;
  }

  async write(values: SettingValue[]): Promise<void> {
    // Bypass list and PAC first, the enabling proxies last.
    const rank = (k: string) => KEYS.indexOf(k as (typeof KEYS)[number]);
    const ordered = [...values].sort((a, b) => rank(a.key) - rank(b.key));
    for (const v of ordered) await this.writeOne(v);
  }

  private async writeOne({ schema, key, value }: SettingValue): Promise<void> {
    switch (key) {
      case "bypass": {
        const domains = parseBypassValue(value);
        // "Empty" is networksetup's documented way to clear the list.
        await this.run(["-setproxybypassdomains", schema, ...(domains.length ? domains : ["Empty"])]);
        return;
      }
      case "autoproxyurl": {
        const [on, ...url] = value.split("|");
        if (url.join("|")) await this.run(["-setautoproxyurl", schema, url.join("|")]);
        await this.run(["-setautoproxystate", schema, on === "1" ? "on" : "off"]);
        return;
      }
      case "webproxy":
      case "securewebproxy": {
        const [on, host = "", port = "0"] = value.split("|");
        const base = key === "webproxy" ? "web" : "secureweb";
        if (host) await this.run([`-set${base}proxy`, schema, host, port, "off"]);
        await this.run([`-set${base}proxystate`, schema, on === "1" ? "on" : "off"]);
        return;
      }
      default:
        throw new Error(`Unknown macOS proxy key ${key}`);
    }
  }

  matches(current: SettingValue, expected: string): boolean {
    if (current.key === "bypass") {
      const a = parseBypassValue(current.value).map((s) => s.toLowerCase());
      const b = parseBypassValue(expected).map((s) => s.toLowerCase());
      return a.length === b.length && a.every((x, i) => x === b[i]);
    }
    if (current.key === "webproxy" || current.key === "securewebproxy") {
      // networksetup cannot clear a host once set, so "disabled and never configured" matches any leftover host/port.
      if (expected.trim().startsWith("0||") && current.value.trim().startsWith("0|")) return true;
    }
    return current.value.trim() === expected.trim();
  }
}

function parseBypassValue(value: string): string[] {
  try {
    const v: unknown = JSON.parse(value);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
