import { execFile } from "node:child_process";
import type {
  AdapterCapabilities,
  PlannedChange,
  ProxyEndpoint,
  SettingValue,
  SystemProxyAdapter,
} from "../types.js";

export type GsettingsRunner = (args: string[]) => Promise<string>;

export const SCHEMAS = [
  "org.gnome.system.proxy",
  "org.gnome.system.proxy.http",
  "org.gnome.system.proxy.https",
  "org.gnome.system.proxy.ftp",
  "org.gnome.system.proxy.socks",
] as const;

const MODE = { schema: "org.gnome.system.proxy", key: "mode" };
const IGNORE = { schema: "org.gnome.system.proxy", key: "ignore-hosts" };

/** Keys Smart Proxy may write. Everything else in the schemas is backed up but left alone. */
const MANAGED_KEYS = [
  MODE,
  IGNORE,
  { schema: "org.gnome.system.proxy.http", key: "host" },
  { schema: "org.gnome.system.proxy.http", key: "port" },
  { schema: "org.gnome.system.proxy.http", key: "enabled" },
  { schema: "org.gnome.system.proxy.http", key: "use-authentication" },
  { schema: "org.gnome.system.proxy.https", key: "host" },
  { schema: "org.gnome.system.proxy.https", key: "port" },
];

export const REQUIRED_IGNORE_HOSTS = [
  "localhost",
  "127.0.0.0/8",
  "::1",
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "169.254.0.0/16",
  "fe80::/10",
  "fc00::/7",
];

export function execGsettings(env: NodeJS.ProcessEnv = process.env): GsettingsRunner {
  return (args) =>
    new Promise((resolve, reject) => {
      // Fixed executable, argument array, no shell.
      execFile("gsettings", args, { timeout: 8000, maxBuffer: 1024 * 1024, env }, (err, stdout, stderr) => {
        if (err) reject(new Error(`gsettings ${args[0]} failed: ${stderr.trim() || err.message}`));
        else resolve(stdout.trim());
      });
    });
}

export function parseStringArray(variant: string): string[] {
  const out: string[] = [];
  for (const m of variant.matchAll(/'((?:[^'\\]|\\.)*)'/g)) out.push((m[1] ?? "").replace(/\\(.)/g, "$1"));
  return out;
}

export function formatStringArray(items: string[]): string {
  if (items.length === 0) return "@as []";
  return `[${items.map((s) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`).join(", ")}]`;
}

const id = (s: { schema: string; key: string }) => `${s.schema} ${s.key}`;

export class GnomeProxyAdapter implements SystemProxyAdapter {
  readonly id = "gnome";

  constructor(
    private readonly run: GsettingsRunner = execGsettings(),
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly skipDesktopCheck = false,
  ) {}

  async capabilities(): Promise<AdapterCapabilities> {
    const desktop = this.env.XDG_CURRENT_DESKTOP ?? "";
    const base = { id: this.id, desktop, locked: [] as string[] };
    if (!this.skipDesktopCheck && !/gnome|unity|budgie|cinnamon|pantheon/i.test(desktop)) {
      return { ...base, supported: false, reason: `This version supports the GNOME desktop only (detected: ${desktop || "unknown"}).` };
    }
    let schemas: string;
    try {
      schemas = await this.run(["list-schemas"]);
    } catch (err) {
      return { ...base, supported: false, reason: `The gsettings tool is not usable: ${(err as Error).message}` };
    }
    if (!schemas.split("\n").includes("org.gnome.system.proxy")) {
      return { ...base, supported: false, reason: "The GNOME proxy settings schema is not installed." };
    }
    const locked: string[] = [];
    for (const k of MANAGED_KEYS) {
      try {
        if ((await this.run(["writable", k.schema, k.key])) !== "true") locked.push(id(k));
      } catch {
        // Key absent on this GNOME version: it is simply not managed.
      }
    }
    if (locked.length > 0) {
      return { ...base, supported: false, locked, reason: "Your administrator has locked the proxy settings, so Smart Proxy cannot change them." };
    }
    return { ...base, supported: true };
  }

  async snapshot(): Promise<SettingValue[]> {
    const out: SettingValue[] = [];
    for (const schema of SCHEMAS) {
      const keys = (await this.run(["list-keys", schema])).split("\n").filter(Boolean).sort();
      for (const key of keys) out.push({ schema, key, value: await this.run(["get", schema, key]) });
    }
    return out;
  }

  plan(snapshot: SettingValue[], endpoint: ProxyEndpoint): PlannedChange[] {
    const current = new Map(snapshot.map((s) => [id(s), s.value]));
    const desired: [{ schema: string; key: string }, string][] = [
      [{ schema: "org.gnome.system.proxy.http", key: "host" }, `'${endpoint.host}'`],
      [{ schema: "org.gnome.system.proxy.http", key: "port" }, String(endpoint.port)],
      [{ schema: "org.gnome.system.proxy.http", key: "enabled" }, "true"],
      [{ schema: "org.gnome.system.proxy.http", key: "use-authentication" }, "false"],
      [{ schema: "org.gnome.system.proxy.https", key: "host" }, `'${endpoint.host}'`],
      [{ schema: "org.gnome.system.proxy.https", key: "port" }, String(endpoint.port)],
    ];
    const existingIgnore = parseStringArray(current.get(id(IGNORE)) ?? "");
    const merged = [...existingIgnore, ...REQUIRED_IGNORE_HOSTS.filter((h) => !existingIgnore.includes(h))];
    desired.push([IGNORE, formatStringArray(merged)]);
    desired.push([MODE, "'manual'"]);

    const changes: PlannedChange[] = [];
    for (const [k, to] of desired) {
      const from = current.get(id(k));
      if (from === undefined) continue; // key does not exist on this GNOME version
      if (!this.matches({ ...k, value: from }, to)) changes.push({ ...k, from, to });
    }
    return changes;
  }

  async apply(changes: PlannedChange[]): Promise<void> {
    await this.write(changes.map((c) => ({ schema: c.schema, key: c.key, value: c.to })));
  }

  async read(keys: { schema: string; key: string }[]): Promise<SettingValue[]> {
    const out: SettingValue[] = [];
    for (const k of keys) out.push({ ...k, value: await this.run(["get", k.schema, k.key]) });
    return out;
  }

  async write(values: SettingValue[]): Promise<void> {
    // Mode goes last so the system never sees "manual" with half-written hosts.
    const ordered = [...values.filter((v) => id(v) !== id(MODE)), ...values.filter((v) => id(v) === id(MODE))];
    for (const v of ordered) await this.run(["set", v.schema, v.key, v.value]);
  }

  matches(current: SettingValue, expected: string): boolean {
    if (id(current) === id(IGNORE)) {
      const a = parseStringArray(current.value);
      const b = parseStringArray(expected);
      return a.length === b.length && a.every((x, i) => x === b[i]);
    }
    return current.value.trim() === expected.trim();
  }
}
