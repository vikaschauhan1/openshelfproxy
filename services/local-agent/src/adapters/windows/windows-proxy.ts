import { execFile } from "node:child_process";
import type {
  AdapterCapabilities,
  PlannedChange,
  ProxyEndpoint,
  SettingValue,
  SystemProxyAdapter,
} from "../types.js";

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}
/** Runs a fixed executable with an argument array. Never rejects on a non-zero exit. */
export type CommandRunner = (file: string, args: string[]) => Promise<CommandResult>;

export const INTERNET_SETTINGS = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
export const ABSENT = "<absent>";

const ENABLE = { schema: INTERNET_SETTINGS, key: "ProxyEnable" };
const SERVER = { schema: INTERNET_SETTINGS, key: "ProxyServer" };
const OVERRIDE = { schema: INTERNET_SETTINGS, key: "ProxyOverride" };
const PAC = { schema: INTERNET_SETTINGS, key: "AutoConfigURL" };
const AUTODETECT = { schema: INTERNET_SETTINGS, key: "AutoDetect" };
const MANAGED_KEYS = [ENABLE, SERVER, OVERRIDE, PAC, AUTODETECT];

export const REQUIRED_OVERRIDES = [
  "localhost",
  "127.*",
  "10.*",
  ...Array.from({ length: 16 }, (_, i) => `172.${16 + i}.*`),
  "192.168.*",
  "169.254.*",
  "<local>",
];

/** Fixed script, no interpolation: tells WinINet that settings changed and to reload them. */
const REFRESH_SCRIPT =
  "$s='[DllImport(\"wininet.dll\")] public static extern bool InternetSetOption(IntPtr h,int o,IntPtr b,int l);';" +
  "$t=Add-Type -MemberDefinition $s -Name W -Namespace SP -PassThru;" +
  "[void]$t::InternetSetOption([IntPtr]::Zero,39,[IntPtr]::Zero,0);" +
  "[void]$t::InternetSetOption([IntPtr]::Zero,37,[IntPtr]::Zero,0)";

export function execCommand(): CommandRunner {
  return (file, args) =>
    new Promise((resolve) => {
      // Fixed executable, argument array, no shell.
      execFile(file, args, { timeout: 15000, maxBuffer: 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
        const code = err ? (typeof (err as NodeJS.ErrnoException).code === "number" ? ((err as NodeJS.ErrnoException).code as unknown as number) : 1) : 0;
        resolve({ code, stdout: String(stdout), stderr: err && !stderr ? err.message : String(stderr) });
      });
    });
}

const id = (s: { schema: string; key: string }) => `${s.schema} ${s.key}`;

/** Canonical value text: "dword:<decimal>", "sz:<text>", "expand_sz:<text>" or "<absent>". */
export function parseRegQuery(stdout: string, name: string): string {
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^\s+(\S+)\s+(REG_[A-Z_]+)(?:\s+(.*))?$/.exec(line);
    if (!m || m[1]?.toLowerCase() !== name.toLowerCase()) continue;
    const data = (m[3] ?? "").trim();
    switch (m[2]) {
      case "REG_DWORD":
        return `dword:${Number.parseInt(data, 16)}`;
      case "REG_SZ":
        return `sz:${data}`;
      case "REG_EXPAND_SZ":
        return `expand_sz:${data}`;
      default:
        throw new Error(`Unsupported registry type ${m[2]} for ${name}`);
    }
  }
  return ABSENT;
}

function sz(value: string): string {
  const i = value.indexOf(":");
  return i < 0 ? "" : value.slice(i + 1);
}

export function parseOverrides(value: string): string[] {
  if (value === ABSENT) return [];
  return sz(value).split(";").map((s) => s.trim()).filter(Boolean);
}

export class WindowsProxyAdapter implements SystemProxyAdapter {
  readonly id = "windows";

  constructor(private readonly run: CommandRunner = execCommand()) {}

  private reg(args: string[]): Promise<CommandResult> {
    return this.run("reg.exe", args);
  }

  async capabilities(): Promise<AdapterCapabilities> {
    const base = { id: this.id, desktop: "windows", locked: [] as string[] };
    let probe: CommandResult;
    try {
      probe = await this.reg(["query", INTERNET_SETTINGS]);
    } catch (err) {
      return { ...base, supported: false, reason: `reg.exe is not usable: ${(err as Error).message}` };
    }
    if (probe.code !== 0) return { ...base, supported: false, reason: "The Windows Internet Settings registry key could not be read." };
    const policies: { key: string; name: string; lockedValue: string; reason: string }[] = [
      { key: "HKCU\\Software\\Policies\\Microsoft\\Internet Explorer\\Control Panel", name: "Proxy", lockedValue: "dword:1", reason: "Your administrator has locked the proxy settings, so Smart Proxy cannot change them." },
      { key: "HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\CurrentVersion\\Internet Settings", name: "ProxySettingsPerUser", lockedValue: "dword:0", reason: "Proxy settings are managed per machine by policy, so Smart Proxy cannot change them as a normal user." },
    ];
    for (const p of policies) {
      const res = await this.reg(["query", p.key, "/v", p.name]);
      if (res.code === 0 && parseRegQuery(res.stdout, p.name) === p.lockedValue) {
        return { ...base, supported: false, locked: [`${p.key} ${p.name}`], reason: p.reason };
      }
    }
    return { ...base, supported: true };
  }

  async snapshot(): Promise<SettingValue[]> {
    return this.read(MANAGED_KEYS);
  }

  plan(snapshot: SettingValue[], endpoint: ProxyEndpoint): PlannedChange[] {
    const current = new Map(snapshot.map((s) => [id(s), s.value]));
    const existing = parseOverrides(current.get(id(OVERRIDE)) ?? ABSENT);
    const lower = new Set(existing.map((e) => e.toLowerCase()));
    const merged = [...existing, ...REQUIRED_OVERRIDES.filter((h) => !lower.has(h.toLowerCase()))];
    const desired: [{ schema: string; key: string }, string][] = [
      [SERVER, `sz:${endpoint.host}:${endpoint.port}`],
      [OVERRIDE, `sz:${merged.join(";")}`],
      [PAC, ABSENT],
      [AUTODETECT, "dword:0"],
      [ENABLE, "dword:1"],
    ];
    const changes: PlannedChange[] = [];
    for (const [k, to] of desired) {
      const from = current.get(id(k)) ?? ABSENT;
      if (!this.matches({ ...k, value: from }, to)) changes.push({ ...k, from, to });
    }
    return changes;
  }

  async apply(changes: PlannedChange[]): Promise<void> {
    await this.write(changes.map((c) => ({ schema: c.schema, key: c.key, value: c.to })));
  }

  async read(keys: { schema: string; key: string }[]): Promise<SettingValue[]> {
    const out: SettingValue[] = [];
    for (const k of keys) {
      const res = await this.reg(["query", k.schema, "/v", k.key]);
      // reg.exe exits 1 both for a missing value and for real errors; only the former is "absent".
      if (res.code !== 0 && !/unable to find|cannot find|not find/i.test(res.stderr + res.stdout)) {
        throw new Error(`reg query ${k.key} failed: ${res.stderr.trim() || `exit ${res.code}`}`);
      }
      out.push({ ...k, value: res.code === 0 ? parseRegQuery(res.stdout, k.key) : ABSENT });
    }
    return out;
  }

  async write(values: SettingValue[]): Promise<void> {
    // ProxyEnable goes last so the system never sees "enabled" with a half-written server.
    const ordered = [...values.filter((v) => id(v) !== id(ENABLE)), ...values.filter((v) => id(v) === id(ENABLE))];
    for (const v of ordered) await this.writeOne(v);
    await this.refresh();
  }

  private async writeOne(v: SettingValue): Promise<void> {
    let res: CommandResult;
    if (v.value === ABSENT) {
      res = await this.reg(["delete", v.schema, "/v", v.key, "/f"]);
      if (res.code !== 0 && /unable to find|cannot find|not find/i.test(res.stderr + res.stdout)) return;
    } else {
      const sep = v.value.indexOf(":");
      const kind = v.value.slice(0, sep);
      const data = v.value.slice(sep + 1);
      const type = ({ dword: "REG_DWORD", sz: "REG_SZ", expand_sz: "REG_EXPAND_SZ" } as Record<string, string | undefined>)[kind];
      if (sep < 0 || !type) throw new Error(`Invalid registry value for ${v.key}`);
      res = await this.reg(["add", v.schema, "/v", v.key, "/t", type, "/d", data, "/f"]);
    }
    if (res.code !== 0) throw new Error(`reg ${v.value === ABSENT ? "delete" : "add"} ${v.key} failed: ${res.stderr.trim() || `exit ${res.code}`}`);
  }

  /** Best effort: the registry is the source of truth, a failed refresh only delays running apps noticing. */
  private async refresh(): Promise<void> {
    try {
      await this.run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", REFRESH_SCRIPT]);
    } catch {
      // ignored
    }
  }

  matches(current: SettingValue, expected: string): boolean {
    if (id(current) === id(OVERRIDE)) {
      const a = parseOverrides(current.value).map((s) => s.toLowerCase());
      const b = parseOverrides(expected).map((s) => s.toLowerCase());
      return a.length === b.length && a.every((x, i) => x === b[i]);
    }
    return current.value.trim() === expected.trim();
  }
}
