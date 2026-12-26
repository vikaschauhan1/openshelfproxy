import { beforeEach, describe, expect, it } from "vitest";
import {
  ABSENT,
  INTERNET_SETTINGS,
  REQUIRED_OVERRIDES,
  WindowsProxyAdapter,
  parseRegQuery,
  type CommandRunner,
} from "../src/adapters/windows/windows-proxy.js";
import { RecoveryStore, restoreSettings, type RecoveryState } from "../src/recovery/recovery.js";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** In-memory stand-in for reg.exe that prints and parses the same text format. */
class FakeRegistry {
  values = new Map<string, { type: string; data: string }>();
  calls: string[][] = [];
  failOn: ((file: string, args: string[]) => boolean) | null = null;

  runner: CommandRunner = async (file, args) => {
    this.calls.push([file, ...args]);
    if (this.failOn?.(file, args)) return { code: 1, stdout: "", stderr: "ERROR: Access is denied." };
    if (file !== "reg.exe") return { code: 0, stdout: "", stderr: "" };
    const [op, key, , name, , type, , data] = args;
    const k = `${key}\\${name}`;
    if (op === "query") {
      if (!name) return { code: 0, stdout: `\r\nHKEY_CURRENT_USER\\x\r\n`, stderr: "" };
      const v = this.values.get(k);
      if (!v) return { code: 1, stdout: "", stderr: "ERROR: The system was unable to find the specified registry key or value." };
      const shown = v.type === "REG_DWORD" ? `0x${Number(v.data).toString(16)}` : v.data;
      return { code: 0, stdout: `\r\nHKEY_CURRENT_USER\\x\r\n    ${name}    ${v.type}    ${shown}\r\n\r\n`, stderr: "" };
    }
    if (op === "add") {
      this.values.set(k, { type: type!, data: data! });
      return { code: 0, stdout: "", stderr: "" };
    }
    if (op === "delete") {
      if (!this.values.delete(k)) return { code: 1, stdout: "", stderr: "ERROR: The system was unable to find the specified registry key or value." };
      return { code: 0, stdout: "", stderr: "" };
    }
    return { code: 1, stdout: "", stderr: "bad" };
  };

  set(name: string, type: string, data: string) {
    this.values.set(`${INTERNET_SETTINGS}\\${name}`, { type, data });
  }
  get(name: string) {
    return this.values.get(`${INTERNET_SETTINGS}\\${name}`);
  }
}

let reg: FakeRegistry;
let adapter: WindowsProxyAdapter;
let dir: string;
const endpoint = { host: "127.0.0.1", port: 8080 };

beforeEach(async () => {
  reg = new FakeRegistry();
  adapter = new WindowsProxyAdapter(reg.runner);
  dir = await mkdtemp(path.join(os.tmpdir(), "sp-win-"));
  return () => rm(dir, { recursive: true, force: true });
});

describe("registry parsing", () => {
  it("parses DWORD, SZ with spaces, empty SZ and missing values", () => {
    expect(parseRegQuery("\r\nK\r\n    ProxyEnable    REG_DWORD    0x1\r\n", "ProxyEnable")).toBe("dword:1");
    expect(parseRegQuery("    ProxyOverride    REG_SZ    a; b;<local>\r\n", "ProxyOverride")).toBe("sz:a; b;<local>");
    expect(parseRegQuery("    ProxyServer    REG_SZ    \r\n", "ProxyServer")).toBe("sz:");
    expect(parseRegQuery("", "ProxyServer")).toBe(ABSENT);
  });
});

describe("WindowsProxyAdapter", () => {
  it("reports supported, and unsupported when policy locks the proxy", async () => {
    expect((await adapter.capabilities()).supported).toBe(true);
    reg.values.set("HKCU\\Software\\Policies\\Microsoft\\Internet Explorer\\Control Panel\\Proxy", { type: "REG_DWORD", data: "1" });
    const caps = await adapter.capabilities();
    expect(caps.supported).toBe(false);
    expect(caps.locked).toHaveLength(1);
  });

  it("snapshots absent values with the sentinel", async () => {
    reg.set("ProxyEnable", "REG_DWORD", "0");
    const snap = await adapter.snapshot();
    expect(snap.find((s) => s.key === "ProxyEnable")?.value).toBe("dword:0");
    expect(snap.find((s) => s.key === "AutoConfigURL")?.value).toBe(ABSENT);
  });

  it("plans enable last, keeps existing overrides and adds the required ones", async () => {
    reg.set("ProxyEnable", "REG_DWORD", "0");
    reg.set("ProxyOverride", "REG_SZ", "*.corp.example;LOCALHOST");
    const plan = adapter.plan(await adapter.snapshot(), endpoint);
    expect(plan.at(-1)).toMatchObject({ key: "ProxyEnable", to: "dword:1" });
    expect(plan.find((c) => c.key === "ProxyServer")?.to).toBe("sz:127.0.0.1:8080");
    const override = plan.find((c) => c.key === "ProxyOverride")!.to.slice(3).split(";");
    expect(override.slice(0, 2)).toEqual(["*.corp.example", "LOCALHOST"]);
    expect(override.filter((o) => o.toLowerCase() === "localhost")).toHaveLength(1);
    for (const r of REQUIRED_OVERRIDES) expect(override.map((o) => o.toLowerCase())).toContain(r.toLowerCase());
    expect(plan.find((c) => c.key === "AutoDetect")?.to).toBe("dword:0");
  });

  it("apply writes via fixed reg.exe argv and refreshes WinINet", async () => {
    await adapter.apply(adapter.plan(await adapter.snapshot(), endpoint));
    expect(reg.get("ProxyEnable")).toEqual({ type: "REG_DWORD", data: "1" });
    expect(reg.get("ProxyServer")).toEqual({ type: "REG_SZ", data: "127.0.0.1:8080" });
    const last = reg.calls.at(-1)!;
    expect(last[0]).toBe("powershell.exe");
    expect(reg.calls.filter((c) => c[1] === "add").at(-1)).toContain("ProxyEnable");
  });

  it("a failed refresh does not fail the write, a failed reg add does", async () => {
    reg.failOn = (f) => f === "powershell.exe";
    await adapter.write([{ schema: INTERNET_SETTINGS, key: "ProxyEnable", value: "dword:0" }]);
    reg.failOn = (f, a) => f === "reg.exe" && a[0] === "add";
    await expect(adapter.write([{ schema: INTERNET_SETTINGS, key: "ProxyEnable", value: "dword:0" }])).rejects.toThrow(/failed/);
  });

  it("matches compares overrides as case-insensitive lists", () => {
    const cur = { schema: INTERNET_SETTINGS, key: "ProxyOverride", value: "sz:A;B" };
    expect(adapter.matches(cur, "sz:a;b")).toBe(true);
    expect(adapter.matches(cur, "sz:a")).toBe(false);
    expect(adapter.matches({ ...cur, key: "ProxyServer", value: "sz:x:1" }, "sz:x:1")).toBe(true);
  });
});

describe("restore with a fake registry", () => {
  async function connect(): Promise<{ store: RecoveryStore }> {
    const store = new RecoveryStore(path.join(dir, "state.json"));
    const backup = await adapter.snapshot();
    const applied = adapter.plan(backup, endpoint);
    const state: RecoveryState = { version: 1, sessionId: "s", adapter: "windows", startedAt: "now", phase: "applying", proxy: endpoint, backup, applied };
    await store.create(state);
    await adapter.apply(applied);
    return { store };
  }
  const dump = () => JSON.stringify([...reg.values].sort());

  it("restores exactly, deleting values that were absent and bringing back a PAC URL", async () => {
    reg.set("ProxyEnable", "REG_DWORD", "0");
    reg.set("ProxyOverride", "REG_SZ", "*.corp.example");
    reg.set("AutoConfigURL", "REG_SZ", "http://pac.example/proxy.pac");
    reg.set("AutoDetect", "REG_DWORD", "1");
    const before = dump();
    const { store } = await connect();
    expect(reg.get("AutoConfigURL")).toBeUndefined();
    expect(reg.get("ProxyServer")).toBeDefined();
    expect(await restoreSettings(adapter, store)).toMatchObject({ status: "restored" });
    expect(dump()).toBe(before);
    expect(await store.load()).toBeNull();
  });

  it("refuses to overwrite settings the user changed afterwards, unless forced", async () => {
    const { store } = await connect();
    reg.set("ProxyServer", "REG_SZ", "other:3128");
    const out = await restoreSettings(adapter, store);
    expect(out.status).toBe("recovery-required");
    expect(reg.get("ProxyServer")?.data).toBe("other:3128");
    expect((await restoreSettings(adapter, store, { force: true })).status).toBe("restored");
    expect(reg.get("ProxyServer")).toBeUndefined();
    expect(reg.get("ProxyEnable")).toBeUndefined();
  });

  it("reports failure and keeps the backup when a write fails mid-restore", async () => {
    const { store } = await connect();
    reg.failOn = (f, a) => f === "reg.exe" && a[0] === "delete";
    expect((await restoreSettings(adapter, store)).status).toBe("failed");
    expect(await store.load()).not.toBeNull();
  });
});
