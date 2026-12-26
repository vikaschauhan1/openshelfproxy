import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execGsettings, GnomeProxyAdapter } from "../src/adapters/linux/gnome-proxy.js";
import { buildServer } from "../src/api/server.js";
import { AuthService } from "../src/auth/auth.js";
import { DirectDialer } from "../src/proxy/dialer.js";
import { RecoveryStore } from "../src/recovery/recovery.js";
import { SessionManager } from "../src/sessions/manager.js";
import { MemorySecretStore, SettingsStore } from "../src/settings/store.js";
import { openDatabase } from "../src/profiles/db.js";
import { HistoryStore } from "../src/profiles/history.js";
import { ProfileStore } from "../src/profiles/store.js";
import { SharingManager } from "../src/sharing/manager.js";
import { NetworkMonitor } from "../src/network/monitor.js";
import { nullLogger } from "../src/util/logger.js";
import { loopbackResolver, permissivePolicy, startEcho } from "./servers.js";

const HOST = "127.0.0.1:8765";
const ORIGIN = `http://${HOST}`;

let dir: string;
let app: FastifyInstance;
let auth: AuthService;
let manager: SessionManager;
let sharing: SharingManager;
let echo: Awaited<ReturnType<typeof startEcho>>;
let cookie: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "sp-api-"));
  const env = { ...process.env, GSETTINGS_BACKEND: "keyfile", XDG_CONFIG_HOME: dir, XDG_CURRENT_DESKTOP: "ubuntu:GNOME" };
  const settings = new SettingsStore(path.join(dir, "settings.json"));
  await settings.load();
  const secrets = new MemorySecretStore();
  echo = await startEcho();
  manager = new SessionManager({
    adapter: new GnomeProxyAdapter(execGsettings(env), env),
    recovery: new RecoveryStore(path.join(dir, "state.json")),
    settings,
    secrets,
    resolver: loopbackResolver,
    probeTarget: { host: "probe.test", port: echo.port },
    dialerFactory: () => new DirectDialer(loopbackResolver, { policy: permissivePolicy }),
  });
  await manager.init();
  auth = new AuthService();
  const db = openDatabase(":memory:");
  sharing = new SharingManager({ dialer: async () => new DirectDialer(loopbackResolver, { policy: permissivePolicy }), discover: () => [] });
  app = await buildServer({
    manager, settings, secrets, auth, logger: nullLogger, version: "test", getPort: () => 8765,
    sharing, profiles: new ProfileStore(db, secrets), history: new HistoryStore(db), network: new NetworkMonitor(() => []),
  });
  const code = auth.createPairingCode();
  const ex = await app.inject({ method: "POST", url: "/api/v1/auth/exchange", headers: { host: HOST, origin: ORIGIN }, payload: { code } });
  cookie = /sp_session=[^;]+/.exec(String(ex.headers["set-cookie"]))![0];
});
afterEach(async () => {
  await sharing.stop();
  await manager.shutdown();
  await app.close();
  await echo.close();
  await rm(dir, { recursive: true, force: true });
});

const authed = (extra: Record<string, string> = {}) => ({ host: HOST, origin: ORIGIN, cookie, ...extra });

describe.skipIf(process.platform !== "linux")("authentication", () => {
  it("pairing code exchange sets an HttpOnly SameSite=Strict cookie and codes are single use", async () => {
    const code = auth.createPairingCode();
    const first = await app.inject({ method: "POST", url: "/api/v1/auth/exchange", headers: { host: HOST, origin: ORIGIN }, payload: { code } });
    expect(first.statusCode).toBe(200);
    const sc = String(first.headers["set-cookie"]);
    expect(sc).toMatch(/HttpOnly/);
    expect(sc).toMatch(/SameSite=Strict/);
    const second = await app.inject({ method: "POST", url: "/api/v1/auth/exchange", headers: { host: HOST, origin: ORIGIN }, payload: { code } });
    expect(second.statusCode).toBe(401);
  });

  it("rejects expired codes", async () => {
    let now = 0;
    const a = new AuthService(() => now);
    const code = a.createPairingCode();
    now += 61_000;
    expect(a.exchange(code)).toBeNull();
  });

  it("rejects unauthenticated requests to protected endpoints", async () => {
    for (const [method, url] of [["GET", "/api/v1/status"], ["POST", "/api/v1/sessions/connect"], ["GET", "/api/v1/settings"], ["GET", "/api/v1/diagnostics"], ["POST", "/api/v1/recovery/restore"]] as const) {
      const res = await app.inject({ method, url, headers: { host: HOST, origin: ORIGIN } });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it("rejects a forged cookie", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/status", headers: { host: HOST, cookie: "sp_session=forged" } });
    expect(res.statusCode).toBe(401);
  });

  it("pairing endpoint needs the admin token and refuses browsers", async () => {
    const no = await app.inject({ method: "POST", url: "/api/v1/auth/pairing", headers: { host: HOST } });
    expect(no.statusCode).toBe(401);
    const browser = await app.inject({ method: "POST", url: "/api/v1/auth/pairing", headers: { host: HOST, origin: ORIGIN, authorization: `Bearer ${auth.adminToken}` } });
    expect(browser.statusCode).toBe(403);
    const ok = await app.inject({ method: "POST", url: "/api/v1/auth/pairing", headers: { host: HOST, authorization: `Bearer ${auth.adminToken}` } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().code).toBeTypeOf("string");
  });

  it("rate-limits code exchange attempts", async () => {
    let last = 0;
    for (let i = 0; i < 15; i++) {
      last = (await app.inject({ method: "POST", url: "/api/v1/auth/exchange", headers: { host: HOST, origin: ORIGIN }, payload: { code: "x".repeat(20) } })).statusCode;
    }
    expect(last).toBe(429);
  });

  it("logout invalidates the session", async () => {
    await app.inject({ method: "POST", url: "/api/v1/auth/logout", headers: authed() });
    expect((await app.inject({ method: "GET", url: "/api/v1/status", headers: authed() })).statusCode).toBe(401);
  });
});

describe.skipIf(process.platform !== "linux")("Host and Origin protection", () => {
  it.each(["evil.example", "evil.example:8765", "127.0.0.1:9999", "127.0.0.1", ""])("rejects Host %j (DNS rebinding)", async (host) => {
    const res = await app.inject({ method: "GET", url: "/api/v1/health", headers: { host } });
    expect(res.statusCode).toBe(421);
  });

  it("accepts localhost as a host name", async () => {
    expect((await app.inject({ method: "GET", url: "/api/v1/health", headers: { host: "localhost:8765" } })).statusCode).toBe(200);
  });

  it("rejects cross-origin requests even with a valid cookie", async () => {
    const res = await app.inject({ method: "POST", url: "/api/v1/sessions/disconnect", headers: authed({ origin: "http://evil.example" }) });
    expect(res.statusCode).toBe(403);
    const get = await app.inject({ method: "GET", url: "/api/v1/status", headers: authed({ origin: "https://evil.example" }) });
    expect(get.statusCode).toBe(403);
  });

  it("requires an Origin header on state-changing requests", async () => {
    const res = await app.inject({ method: "POST", url: "/api/v1/sessions/disconnect", headers: { host: HOST, cookie } });
    expect(res.statusCode).toBe(403);
  });

  it("sets security headers", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/health", headers: { host: HOST } });
    expect(res.headers["x-frame-options"]).toBe("DENY");
    expect(res.headers["content-security-policy"]).toContain("default-src 'self'");
  });
});

describe.skipIf(process.platform !== "linux")("API behaviour", () => {
  it("validates input with schemas", async () => {
    const bad = await app.inject({ method: "PUT", url: "/api/v1/upstream", headers: authed(), payload: { type: "http", host: "a b; rm -rf /", port: 80 } });
    expect(bad.statusCode).toBe(400);
    const badPort = await app.inject({ method: "PUT", url: "/api/v1/upstream", headers: authed(), payload: { type: "http", host: "x.example", port: 70000 } });
    expect(badPort.statusCode).toBe(400);
    const extra = await app.inject({ method: "POST", url: "/api/v1/sessions/connect", headers: authed(), payload: { approve: true, command: "id" } });
    expect(extra.statusCode).toBe(400);
  });

  it("connect without permission returns the planned changes and changes nothing", async () => {
    const res = await app.inject({ method: "POST", url: "/api/v1/sessions/connect", headers: authed(), payload: {} });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("PERMISSION_REQUIRED");
    expect(res.json().plan.changes.length).toBeGreaterThan(0);
    expect(manager.status().state).toBe("DISCONNECTED");
  });

  it("connect with approval, status, disconnect", async () => {
    const c = await app.inject({ method: "POST", url: "/api/v1/sessions/connect", headers: authed(), payload: { approve: true } });
    expect(c.statusCode).toBe(200);
    expect(c.json().state).toBe("CONNECTED");
    expect((await app.inject({ method: "GET", url: "/api/v1/status", headers: authed() })).json().state).toBe("CONNECTED");
    const d = await app.inject({ method: "POST", url: "/api/v1/sessions/disconnect", headers: authed(), payload: {} });
    expect(d.json().state).toBe("DISCONNECTED");
  });

  it("never exposes secrets in settings, status or diagnostics", async () => {
    await app.inject({ method: "PUT", url: "/api/v1/upstream", headers: authed(), payload: { type: "http", host: "up.example", port: 3128, username: "alice", password: "s3cret-pw" } });
    for (const url of ["/api/v1/settings", "/api/v1/status", "/api/v1/diagnostics", "/api/v1/capabilities"]) {
      const body = (await app.inject({ method: "GET", url, headers: authed() })).body;
      expect(body, url).not.toContain("s3cret-pw");
      expect(body, url).not.toContain(auth.adminToken);
    }
    const settings = (await app.inject({ method: "GET", url: "/api/v1/settings", headers: authed() })).json();
    expect(settings.upstream).toMatchObject({ host: "up.example", username: "alice" });
    expect(settings.upstream.password).toBeUndefined();
  });

  it("blocks settings changes while connected", async () => {
    await app.inject({ method: "POST", url: "/api/v1/sessions/connect", headers: authed(), payload: { approve: true } });
    const res = await app.inject({ method: "POST", url: "/api/v1/settings/revoke-permission", headers: authed(), payload: {} });
    expect(res.statusCode).toBe(409);
  });

  it("revokes permission when disconnected", async () => {
    await app.inject({ method: "POST", url: "/api/v1/sessions/connect", headers: authed(), payload: { approve: true } });
    await app.inject({ method: "POST", url: "/api/v1/sessions/disconnect", headers: authed(), payload: {} });
    const res = await app.inject({ method: "POST", url: "/api/v1/settings/revoke-permission", headers: authed(), payload: {} });
    expect(res.json().permissionGranted).toBe(false);
  });

  it("upstream test reports an unreachable upstream", async () => {
    const res = await app.inject({ method: "POST", url: "/api/v1/upstream/test", headers: authed(), payload: { type: "http", host: "127.0.0.1", port: 9 } });
    expect(res.json()).toMatchObject({ ok: false, code: "UNREACHABLE" });
    expect(res.json().steps[0]).toMatchObject({ name: "reach", ok: false });
  });

  it("offers no arbitrary command endpoint", async () => {
    for (const url of ["/api/v1/exec", "/api/v1/shell", "/api/v1/run"]) {
      expect((await app.inject({ method: "POST", url, headers: authed(), payload: { cmd: "id" } })).statusCode).toBe(404);
    }
  });

  it("WebSocket requires session and Origin", async () => {
    await expect(app.injectWS("/api/v1/events", { headers: { host: HOST, origin: ORIGIN } })).rejects.toThrow(/401/);
    await expect(app.injectWS("/api/v1/events", { headers: authed({ origin: "http://evil.example" }) })).rejects.toThrow(/403/);
    await expect(app.injectWS("/api/v1/events", { headers: authed({ host: "evil.example" }) })).rejects.toThrow(/421/);
    const ws = await app.injectWS("/api/v1/events", { headers: authed() });
    const msg = await new Promise<string>((r) => ws.once("message", (d) => r(String(d))));
    expect(JSON.parse(msg)).toMatchObject({ type: "status", data: { state: "DISCONNECTED" } });
    ws.close();
  });

  it("profiles: CRUD, no secrets in responses, activate, delete", async () => {
    const make = (over = {}) => app.inject({ method: "POST", url: "/api/v1/profiles", headers: authed(), payload: { name: "Work", protocol: "http", host: "up.example", port: 3128, username: "bob", password: "pw-123456", ...over } });
    const created = await make();
    expect(created.statusCode).toBe(201);
    const p = created.json();
    expect(p).toMatchObject({ name: "Work", authEnabled: true, hasPassword: true, kind: "existing" });
    expect(created.body).not.toContain("pw-123456");
    expect((await make()).statusCode).toBe(409);
    expect((await app.inject({ method: "POST", url: "/api/v1/profiles", headers: authed(), payload: { name: "x", protocol: "ftp", host: "a", port: 1 } })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/api/v1/profiles/not-a-uuid", headers: authed() })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/api/v1/profiles/00000000-0000-4000-8000-000000000000", headers: authed() })).statusCode).toBe(404);
    const list = await app.inject({ method: "GET", url: "/api/v1/profiles", headers: authed() });
    expect(list.body).not.toContain("pw-123456");
    expect(list.json().profiles).toHaveLength(1);

    const upd = await app.inject({ method: "PUT", url: `/api/v1/profiles/${p.id}`, headers: authed(), payload: { name: "Work", kind: "phone", protocol: "socks5", host: "10.0.0.8", port: 1080 } });
    expect(upd.json()).toMatchObject({ kind: "phone", protocol: "socks5", authEnabled: false, hasPassword: false });

    const act = await app.inject({ method: "POST", url: `/api/v1/profiles/${p.id}/activate`, headers: authed(), payload: {} });
    expect(act.json().upstream).toMatchObject({ enabled: true, type: "socks5", host: "10.0.0.8", profileId: p.id });
    expect((await app.inject({ method: "GET", url: "/api/v1/profiles", headers: authed() })).json().activeProfileId).toBe(p.id);

    expect((await app.inject({ method: "DELETE", url: `/api/v1/profiles/${p.id}`, headers: authed() })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/v1/settings", headers: authed() })).json().upstream).toBeNull();
  });

  it("profile test reports an unreachable phone with a hint", async () => {
    const p = (await app.inject({ method: "POST", url: "/api/v1/profiles", headers: authed(), payload: { name: "Pixel", kind: "phone", protocol: "http", host: "127.0.0.1", port: 9 } })).json();
    const r = (await app.inject({ method: "POST", url: `/api/v1/profiles/${p.id}/test`, headers: authed(), payload: {} })).json();
    expect(r).toMatchObject({ ok: false, code: "UNREACHABLE" });
    expect(r.hint).toMatch(/same network/);
  });

  it("sharing endpoints: auth required, start/stop, credentials only via their own endpoint, devices list", async () => {
    expect((await app.inject({ method: "GET", url: "/api/v1/sharing/credentials", headers: { host: HOST } })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/api/v1/sharing/credentials", headers: authed() })).statusCode).toBe(409);
    const bad = await app.inject({ method: "POST", url: "/api/v1/sharing/start", headers: authed(), payload: { protocol: "http" } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe("NO_INTERFACE");
    expect((await app.inject({ method: "POST", url: "/api/v1/sharing/start", headers: authed(), payload: { protocol: "http", interfaceName: "eth0; rm -rf" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/api/v1/devices", headers: authed() })).json()).toEqual({ devices: [] });
    expect((await app.inject({ method: "POST", url: "/api/v1/devices/abc/revoke", headers: authed(), payload: {} })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/v1/sharing/qr", headers: authed() })).statusCode).toBe(409);
  });

  it("network, history and capabilities endpoints respond with real data shapes", async () => {
    const net = (await app.inject({ method: "GET", url: "/api/v1/network/interfaces", headers: authed() })).json();
    expect(Array.isArray(net.interfaces)).toBe(true);
    expect((await app.inject({ method: "GET", url: "/api/v1/history", headers: authed() })).json()).toEqual({ sessions: [] });
    const caps = (await app.inject({ method: "GET", url: "/api/v1/capabilities", headers: authed() })).json();
    expect(caps.modes.map((m: { id: string }) => m.id)).toEqual(["local-proxy", "computer-provides", "phone-provides", "existing-proxy"]);
    expect(caps.fullDeviceRouting.supported).toBe(false);
    const st = await app.inject({ method: "PUT", url: "/api/v1/settings", headers: authed(), payload: { autoReconnect: false, interfacePreference: "wifi" } });
    expect(st.json()).toMatchObject({ autoReconnect: false, interfacePreference: "wifi" });
  });
});
