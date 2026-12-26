import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { MacProxyAdapter, parseBypass, parseServices, type NetworksetupRunner } from "../src/adapters/macos/macos-proxy.js";
import { RecoveryStore, restoreSettings, type RecoveryState } from "../src/recovery/recovery.js";

interface Svc {
  web: { on: boolean; host: string; port: number };
  secure: { on: boolean; host: string; port: number };
  pac: { on: boolean; url: string };
  bypass: string[];
}

class FakeNetworksetup {
  services = new Map<string, Svc>();
  disabled = ["Thunderbolt Bridge"];
  calls: string[][] = [];
  add(name: string, svc: Partial<Svc> = {}) {
    this.services.set(name, {
      web: { on: false, host: "", port: 0 },
      secure: { on: false, host: "", port: 0 },
      pac: { on: false, url: "" },
      bypass: [],
      ...svc,
    });
  }
  private proxyText(p: { on: boolean; host: string; port: number }) {
    return `Enabled: ${p.on ? "Yes" : "No"}\nServer: ${p.host}\nPort: ${p.port}\nAuthenticated Proxy Enabled: 0`;
  }
  runner: NetworksetupRunner = async (args) => {
    this.calls.push(args);
    const [op, name = "", ...rest] = args;
    if (op === "-listallnetworkservices") {
      return ["An asterisk (*) denotes that a network service is disabled.", ...this.disabled.map((d) => `*${d}`), ...this.services.keys()].join("\n");
    }
    const s = this.services.get(name);
    if (!s) throw new Error(`${name} is not a recognized network service.`);
    switch (op) {
      case "-getwebproxy": return this.proxyText(s.web);
      case "-getsecurewebproxy": return this.proxyText(s.secure);
      case "-getautoproxyurl": return `URL: ${s.pac.url || "(null)"}\nEnabled: ${s.pac.on ? "Yes" : "No"}`;
      case "-getproxybypassdomains": return s.bypass.length ? s.bypass.join("\n") : "There aren't any bypass domains set on this service.";
      case "-setwebproxy": s.web = { on: true, host: rest[0]!, port: Number(rest[1]) }; return "";
      case "-setsecurewebproxy": s.secure = { on: true, host: rest[0]!, port: Number(rest[1]) }; return "";
      case "-setwebproxystate": s.web.on = rest[0] === "on"; return "";
      case "-setsecurewebproxystate": s.secure.on = rest[0] === "on"; return "";
      case "-setautoproxyurl": s.pac.url = rest[0]!; s.pac.on = true; return "";
      case "-setautoproxystate": s.pac.on = rest[0] === "on"; return "";
      case "-setproxybypassdomains": s.bypass = rest[0] === "Empty" ? [] : rest; return "";
    }
    throw new Error(`unexpected ${op}`);
  };
}

let ns: FakeNetworksetup;
let adapter: MacProxyAdapter;
let dir: string;
const endpoint = { host: "127.0.0.1", port: 8080 };

beforeEach(async () => {
  ns = new FakeNetworksetup();
  adapter = new MacProxyAdapter(ns.runner);
  dir = await mkdtemp(path.join(os.tmpdir(), "sp-mac-"));
  return () => rm(dir, { recursive: true, force: true });
});

describe("networksetup parsing", () => {
  it("skips the notice line and disabled services", () => {
    expect(parseServices("An asterisk (*) denotes that a network service is disabled.\n*Bridge\nWi-Fi\nUSB 10/100 LAN")).toEqual(["Wi-Fi", "USB 10/100 LAN"]);
  });
  it("parses the empty bypass message", () => {
    expect(parseBypass("There aren't any bypass domains set on this service.")).toEqual([]);
    expect(parseBypass("*.local\n169.254/16")).toEqual(["*.local", "169.254/16"]);
  });
});

describe("MacProxyAdapter", () => {
  it("is unsupported when there are no enabled services, and when networksetup fails", async () => {
    expect((await adapter.capabilities()).supported).toBe(false);
    ns.add("Wi-Fi");
    expect((await adapter.capabilities()).supported).toBe(true);
    const broken = new MacProxyAdapter(async () => { throw new Error("not found"); });
    expect((await broken.capabilities()).reason).toMatch(/networksetup/);
  });

  it("snapshots every enabled service only", async () => {
    ns.add("Wi-Fi");
    ns.add("Ethernet");
    const snap = await adapter.snapshot();
    expect(new Set(snap.map((s) => s.schema))).toEqual(new Set(["Wi-Fi", "Ethernet"]));
    expect(snap).toHaveLength(8);
    expect(snap.find((s) => s.schema === "Wi-Fi" && s.key === "webproxy")?.value).toBe("0||0");
  });

  it("plans proxies on for each service, merges bypass, disables but remembers PAC", async () => {
    ns.add("Wi-Fi", { bypass: ["*.corp"], pac: { on: true, url: "http://pac/x.pac" } });
    const plan = adapter.plan(await adapter.snapshot(), endpoint);
    expect(plan.find((c) => c.key === "webproxy")?.to).toBe("1|127.0.0.1|8080");
    expect(plan.find((c) => c.key === "securewebproxy")?.to).toBe("1|127.0.0.1|8080");
    expect(plan.find((c) => c.key === "autoproxyurl")?.to).toBe("0|http://pac/x.pac");
    expect(JSON.parse(plan.find((c) => c.key === "bypass")!.to).slice(0, 2)).toEqual(["*.corp", "localhost"]);
  });

  it("matches compares bypass as lists and others exactly", () => {
    expect(adapter.matches({ schema: "Wi-Fi", key: "bypass", value: '["A","b"]' }, '["a","B"]')).toBe(true);
    expect(adapter.matches({ schema: "Wi-Fi", key: "webproxy", value: "1|h|1" }, "1|h|2")).toBe(false);
  });
});

describe("restore with a fake networksetup", () => {
  async function connect() {
    const store = new RecoveryStore(path.join(dir, "state.json"));
    const backup = await adapter.snapshot();
    const applied = adapter.plan(backup, endpoint);
    const state: RecoveryState = { version: 1, sessionId: "s", adapter: "macos", startedAt: "now", phase: "applying", proxy: endpoint, backup, applied };
    await store.create(state);
    await adapter.apply(applied);
    return store;
  }

  it("restores exactly: disabled-with-host, PAC, bypass list, untouched service", async () => {
    ns.add("Wi-Fi", {
      web: { on: false, host: "old.proxy", port: 3128 },
      pac: { on: true, url: "http://pac.example/a.pac" },
      bypass: ["*.corp", "10.1.0.0/16"],
    });
    ns.add("Ethernet");
    const store = await connect();
    const wifi = ns.services.get("Wi-Fi")!;
    expect(wifi.web).toMatchObject({ on: true, host: "127.0.0.1", port: 8080 });
    expect(wifi.pac.on).toBe(false);
    expect(ns.services.get("Ethernet")!.secure.on).toBe(true);
    expect(await restoreSettings(adapter, store)).toMatchObject({ status: "restored" });
    // A never-configured service keeps a disabled leftover host: networksetup cannot clear it.
    expect(ns.services.get("Wi-Fi")).toEqual({ web: { on: false, host: "old.proxy", port: 3128 }, secure: { on: false, host: "127.0.0.1", port: 8080 }, pac: { on: true, url: "http://pac.example/a.pac" }, bypass: ["*.corp", "10.1.0.0/16"] });
    expect(ns.services.get("Ethernet")).toMatchObject({ web: { on: false }, secure: { on: false }, pac: { on: false }, bypass: [] });
  });

  it("does not overwrite a proxy the user changed, unless forced", async () => {
    ns.add("Wi-Fi");
    const store = await connect();
    ns.services.get("Wi-Fi")!.web = { on: true, host: "mine", port: 1 };
    expect((await restoreSettings(adapter, store)).status).toBe("recovery-required");
    expect(ns.services.get("Wi-Fi")!.web.host).toBe("mine");
    expect(await restoreSettings(adapter, store, { force: true })).toMatchObject({ status: "restored" });
    expect(ns.services.get("Wi-Fi")!.web).toMatchObject({ on: false });
  });

  it("enables the proxies last when writing", async () => {
    ns.add("Wi-Fi");
    await connect();
    const idx = (op: string) => ns.calls.findIndex((c) => c[0] === op);
    expect(idx("-setproxybypassdomains")).toBeLessThan(idx("-setwebproxy"));
  });
});
