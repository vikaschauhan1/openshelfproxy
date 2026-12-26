import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execGsettings, GnomeProxyAdapter } from "../src/adapters/linux/gnome-proxy.js";
import { DirectDialer } from "../src/proxy/dialer.js";
import { HttpProxyEngine } from "../src/proxy/engine.js";
import { createUpstreamDialer } from "../src/proxy/upstream.js";
import { RecoveryStore } from "../src/recovery/recovery.js";
import { SessionManager } from "../src/sessions/manager.js";
import { MemorySecretStore, SettingsStore } from "../src/settings/store.js";
import { deadPort, loopbackResolver, permissivePolicy, startEcho, startFakeHttpUpstream, startFakeSocks5 } from "./servers.js";

let dir: string;
let env: NodeJS.ProcessEnv;
let adapter: GnomeProxyAdapter;
let recovery: RecoveryStore;
let settings: SettingsStore;
let secrets: MemorySecretStore;
let echo: Awaited<ReturnType<typeof startEcho>>;
const get = (k: string, schema = "org.gnome.system.proxy") => execGsettings(env)(["get", schema, k]);

function manager(extra: Partial<ConstructorParameters<typeof SessionManager>[0]> = {}) {
  return new SessionManager({
    adapter,
    recovery,
    settings,
    secrets,
    resolver: loopbackResolver,
    probeTarget: { host: "probe.test", port: echo.port },
    dialerFactory: (up) =>
      up ? createUpstreamDialer(up, { policy: permissivePolicy }) : new DirectDialer(loopbackResolver, { policy: permissivePolicy }),
    ...extra,
  });
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "sp-sess-"));
  env = { ...process.env, GSETTINGS_BACKEND: "keyfile", XDG_CONFIG_HOME: dir, XDG_CURRENT_DESKTOP: "ubuntu:GNOME" };
  adapter = new GnomeProxyAdapter(execGsettings(env), env);
  recovery = new RecoveryStore(path.join(dir, "state.json"));
  settings = new SettingsStore(path.join(dir, "settings.json"));
  await settings.load();
  secrets = new MemorySecretStore();
  echo = await startEcho();
});
afterEach(async () => {
  await echo.close();
  await rm(dir, { recursive: true, force: true });
});

describe.skipIf(process.platform !== "linux")("session lifecycle", () => {
  it("cancel on the permission dialog changes nothing (acceptance #6)", async () => {
    const before = await adapter.snapshot();
    const m = manager();
    await m.init();
    const res = await m.connect();
    expect(res.status).toBe("permission-required");
    if (res.status === "permission-required") expect(res.plan.changes.length).toBeGreaterThan(0);
    expect(m.status().state).toBe("DISCONNECTED");
    expect(m.status().proxy).toBeNull();
    expect(await adapter.snapshot()).toEqual(before);
    expect(await recovery.load()).toBeNull();
    expect(settings.get().permissionGranted).toBe(false);
  });

  it("connects after approval, verifies, then disconnect restores exactly (acceptance #3)", async () => {
    const run = execGsettings(env);
    await run(["set", "org.gnome.system.proxy", "mode", "'auto'"]);
    await run(["set", "org.gnome.system.proxy", "autoconfig-url", "'http://pac.example/p.pac'"]);
    const before = await adapter.snapshot();
    const m = manager();
    await m.init();
    const states: string[] = [];
    m.on("status", (s) => states.push(s.state));
    await m.connect({ approve: true });
    const st = m.status();
    expect(st.state).toBe("CONNECTED");
    expect(st.proxy?.host).toBe("127.0.0.1");
    expect(await get("mode")).toBe("'manual'");
    expect(await get("host", "org.gnome.system.proxy.http")).toBe("'127.0.0.1'");
    expect(await get("port", "org.gnome.system.proxy.http")).toBe(String(st.proxy?.port));
    expect(states).toEqual(["STARTING_PROXY", "BACKING_UP_CONFIGURATION", "CONFIGURING_SYSTEM_PROXY", "VALIDATING_PROXY", "CONNECTED"]);
    expect(settings.get().permissionGranted).toBe(true);

    await m.disconnect();
    expect(m.status().state).toBe("DISCONNECTED");
    expect(await adapter.snapshot()).toEqual(before);
    expect(await recovery.load()).toBeNull();
  });

  it("second connect needs no new permission, and CONNECTED needs a working proxy path", async () => {
    await settings.update({ permissionGranted: true });
    const m = manager({ probeTarget: { host: "probe.test", port: await deadPort() } });
    await m.init();
    const before = await adapter.snapshot();
    await expect(m.connect()).rejects.toMatchObject({ code: "NO_INTERNET" });
    expect(m.status().state).toBe("ERROR");
    expect(await adapter.snapshot()).toEqual(before);
    expect(await recovery.load()).toBeNull();
    expect(m.status().proxy).toBeNull();
  });

  it("restores stale settings at startup after an agent crash (acceptance #4/#5)", async () => {
    await settings.update({ permissionGranted: true });
    const before = await adapter.snapshot();
    const m1 = manager();
    await m1.init();
    await m1.connect();
    // Simulate SIGKILL: the proxy dies, state file and changed settings stay behind.
    expect(await get("mode")).toBe("'manual'");
    const m2 = manager();
    await m2.init();
    expect(m2.status().state).toBe("DISCONNECTED");
    expect(await adapter.snapshot()).toEqual(before);
    await m1.shutdown();
  });

  it("enters RECOVERY_REQUIRED instead of clobbering changes the user made, and recovers with force", async () => {
    await settings.update({ permissionGranted: true });
    const before = await adapter.snapshot();
    const m = manager();
    await m.init();
    await m.connect();
    await execGsettings(env)(["set", "org.gnome.system.proxy.http", "host", "'someone-else'"]);
    await m.disconnect();
    expect(m.status().state).toBe("RECOVERY_REQUIRED");
    expect(m.status().diverged.length).toBeGreaterThan(0);
    expect(await get("host", "org.gnome.system.proxy.http")).toBe("'someone-else'");
    await m.recover(true);
    expect(m.status().state).toBe("DISCONNECTED");
    expect(await adapter.snapshot()).toEqual(before);
  });

  it("refuses to connect on an unsupported desktop and changes nothing", async () => {
    const kde = new GnomeProxyAdapter(execGsettings(env), { ...env, XDG_CURRENT_DESKTOP: "KDE" });
    const m = manager({ adapter: kde });
    await m.init();
    await expect(m.connect({ approve: true })).rejects.toMatchObject({ code: "UNSUPPORTED" });
    expect(await recovery.load()).toBeNull();
  });

  it("rejects connect while already connected and handles repeated disconnect", async () => {
    await settings.update({ permissionGranted: true });
    const m = manager();
    await m.init();
    await m.connect();
    await expect(m.connect()).rejects.toMatchObject({ code: "INVALID_STATE" });
    await m.disconnect();
    await m.disconnect();
    expect(m.status().state).toBe("DISCONNECTED");
  });

  it("graceful shutdown restores settings", async () => {
    await settings.update({ permissionGranted: true });
    const before = await adapter.snapshot();
    const m = manager();
    await m.init();
    await m.connect();
    await m.shutdown();
    expect(await adapter.snapshot()).toEqual(before);
  });
});

describe.skipIf(process.platform !== "linux")("with an upstream (acceptance #9, #10)", () => {
  it("routes through the upstream with stored credentials; wrong password blocks CONNECTED", async () => {
    const up = await startFakeHttpUpstream({ user: "u", pass: "p" });
    await settings.update({ permissionGranted: true, upstream: { enabled: true, type: "http", host: "127.0.0.1", port: up.port, username: "u" } });
    await secrets.set("upstream", "p");
    const m = manager();
    await m.init();
    await m.connect();
    expect(m.status().upstream).toMatchObject({ type: "http", port: up.port });
    expect(up.seen).toEqual([`probe.test:${echo.port}`]);
    await m.disconnect();

    const before = await adapter.snapshot();
    await expect(m.connect({ upstreamPassword: "wrong" })).rejects.toMatchObject({ code: "UPSTREAM_FAILED" });
    expect(await adapter.snapshot()).toEqual(before);
    await up.close();
  });

  it("routes through a SOCKS5 upstream", async () => {
    const up = await startFakeSocks5();
    await settings.update({ permissionGranted: true, upstream: { enabled: true, type: "socks5", host: "127.0.0.1", port: up.port } });
    const m = manager();
    await m.init();
    await m.connect();
    expect(up.requests[0]).toMatchObject({ host: "probe.test", port: echo.port });
    await m.shutdown();
    await up.close();
  });

  it("fails with a clear error and no direct fallback when the upstream is down", async () => {
    const dead = await deadPort();
    await settings.update({ permissionGranted: true, upstream: { enabled: true, type: "socks5", host: "127.0.0.1", port: dead } });
    const before = await adapter.snapshot();
    const m = new SessionManager({
      adapter, recovery, settings, secrets, resolver: loopbackResolver,
      probeTarget: { host: "probe.test", port: echo.port },
    });
    await m.init();
    await expect(m.connect()).rejects.toMatchObject({ code: "UPSTREAM_FAILED" });
    expect(await adapter.snapshot()).toEqual(before);
  });

  it("asks for the password when it cannot be found", async () => {
    await settings.update({ permissionGranted: true, upstream: { enabled: true, type: "http", host: "127.0.0.1", port: 9, username: "u" } });
    const m = manager();
    await m.init();
    await expect(m.connect()).rejects.toMatchObject({ code: "UPSTREAM_PASSWORD_REQUIRED" });
    expect(await recovery.load()).toBeNull();
  });
});


describe.skipIf(process.platform !== "linux")("network changes and reconnect (phase 5)", () => {
  const fast = { sleep: async () => {} };

  it("revalidates after a network change and stays connected when traffic still flows", async () => {
    await settings.update({ permissionGranted: true });
    const m = manager({ backoff: fast });
    await m.init();
    await m.connect();
    const states: string[] = [];
    m.on("status", (s) => states.push(s.state));
    await m.handleNetworkChange();
    expect(states).toEqual(["RECONNECTING", "CONNECTED"]);
    expect(m.status().state).toBe("CONNECTED");
    await m.shutdown();
  });

  it("restores the settings and reports an error when the network does not come back", async () => {
    await settings.update({ permissionGranted: true, autoReconnect: true });
    const before = await adapter.snapshot();
    const m = manager({ backoff: fast });
    await m.init();
    await m.connect();
    await echo.close();
    await m.handleNetworkChange();
    expect(m.status().state).toBe("ERROR");
    expect(m.status().error?.code).toBe("NETWORK_LOST");
    expect(await adapter.snapshot()).toEqual(before);
    expect(await recovery.load()).toBeNull();
    echo = await startEcho();
  });

  it("with auto-reconnect on, recovers when the network returns during the retries", async () => {
    await settings.update({ permissionGranted: true, autoReconnect: true });
    const m = manager({ probeTarget: { host: "probe.test", port: echo.port }, backoff: { sleep: async () => {} } });
    await m.init();
    await m.connect();
    const port = echo.port;
    await echo.close();
    let calls = 0;
    const revive = async () => {
      if (++calls === 2) {
        const net = await import("node:net");
        const srv = net.createServer((s) => s.on("data", (d) => s.write(d)).on("error", () => {}));
        await new Promise<void>((r) => srv.listen(port, "127.0.0.1", r));
        echo = { port, close: () => new Promise<void>((r) => srv.close(() => r())) };
      }
    };
    const result = m.reconnect("test");
    await revive();
    await revive();
    expect(await result).toBe(true);
    expect(m.status().state).toBe("CONNECTED");
    await m.shutdown();
  });

  it("with auto-reconnect off, gives up after one failed check", async () => {
    await settings.update({ permissionGranted: true, autoReconnect: false });
    const m = manager({ backoff: fast });
    await m.init();
    await m.connect();
    await echo.close();
    let probes = 0;
    m.on("status", (s) => s.state === "RECONNECTING" && probes++);
    await m.reconnect("test");
    expect(probes).toBe(1);
    expect(m.status().state).toBe("ERROR");
    echo = await startEcho();
  });

  it("a network change while disconnected does nothing", async () => {
    const m = manager();
    await m.init();
    await m.handleNetworkChange();
    expect(m.status().state).toBe("DISCONNECTED");
  });
});

describe.skipIf(process.platform !== "linux")("proxy dies while connected", () => {
  it("restores the system settings and reports an error", async () => {
    await settings.update({ permissionGranted: true });
    const before = await adapter.snapshot();
    let engine: HttpProxyEngine | undefined;
    const m = manager({
      watchdogMs: 50,
      createEngine: (dialer, port) => (engine = new HttpProxyEngine({ dialer, preferredPort: port })),
    });
    await m.init();
    await m.connect();
    expect(m.status().state).toBe("CONNECTED");
    await engine!.stop();
    for (let i = 0; i < 60 && m.status().state !== "ERROR"; i++) await new Promise((r) => setTimeout(r, 50));
    expect(m.status().state).toBe("ERROR");
    expect(m.status().error?.code).toBe("PROXY_STOPPED");
    expect(await adapter.snapshot()).toEqual(before);
    expect(await recovery.load()).toBeNull();
  });
});
