import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/profiles/db.js";
import { diagnoseUpstream } from "../src/profiles/diagnose.js";
import { HistoryStore } from "../src/profiles/history.js";
import { ProfileStore, ProfileError } from "../src/profiles/store.js";
import { MemorySecretStore } from "../src/settings/store.js";
import type { StatusView } from "../src/sessions/manager.js";
import { deadPort, startFakeHttpUpstream, startFakeSocks5, startEcho } from "./servers.js";

const base = { protocol: "http" as const, host: "p.example", port: 3128, kind: "existing" as const };

describe("ProfileStore (SQLite)", () => {
  it("creates, lists, updates and deletes; passwords go to the secret store only", async () => {
    const db = openDatabase(":memory:");
    const secrets = new MemorySecretStore();
    const s = new ProfileStore(db, secrets);
    const p = await s.create({ ...base, name: "A", username: "u", password: "topsecret" });
    expect(p).toMatchObject({ authEnabled: true, hasPassword: true });
    expect(JSON.stringify(db.prepare("SELECT * FROM proxy_profiles").all())).not.toContain("topsecret");
    expect(await s.password(p.id)).toBe("topsecret");
    expect(s.secretNameOf(p.id)).toBe(`profile:${p.id}`);

    const kept = await s.update(p.id, { ...base, name: "A2", username: "u" });
    expect(kept.name).toBe("A2");
    expect(await s.password(p.id)).toBe("topsecret");
    const cleared = await s.update(p.id, { ...base, name: "A2", username: "u", clearPassword: true });
    expect(cleared.hasPassword).toBe(false);
    const noAuth = await s.update(p.id, { ...base, name: "A2" });
    expect(noAuth).toMatchObject({ authEnabled: false, username: null });

    await s.delete(p.id);
    expect(await s.list()).toEqual([]);
    await expect(s.get(p.id)).rejects.toBeInstanceOf(ProfileError);
  });

  it("enforces unique names and valid protocol/port at the database level", async () => {
    const db = openDatabase(":memory:");
    const s = new ProfileStore(db, new MemorySecretStore());
    await s.create({ ...base, name: "dup" });
    await expect(s.create({ ...base, name: "dup" })).rejects.toMatchObject({ code: "DUPLICATE_NAME" });
    expect(() => db.prepare("INSERT INTO proxy_profiles (id,name,kind,protocol,host,port,created_at,updated_at) VALUES ('x','y','existing','http','h',70000,'t','t')").run()).toThrow();
  });

  it("migrations are idempotent across opens", async () => {
    const dir = (await import("node:fs/promises")).mkdtemp;
    const os = await import("node:os");
    const path = await import("node:path");
    const d = await dir(path.join(os.tmpdir(), "sp-db-"));
    const file = path.join(d, "x.db");
    const a = openDatabase(file);
    await new ProfileStore(a, new MemorySecretStore()).create({ ...base, name: "persist" });
    a.close();
    const b = openDatabase(file);
    expect((await new ProfileStore(b, new MemorySecretStore()).list()).map((p) => p.name)).toEqual(["persist"]);
    if (process.platform !== "win32") {
      const { statSync } = await import("node:fs");
      expect(statSync(file).mode & 0o077).toBe(0);
    }
    expect((b.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(1);
    b.close();
  });
});

describe("HistoryStore", () => {
  const status = (over: Partial<StatusView>): StatusView => ({
    state: "CONNECTED", sessionId: "s1", proxy: { host: "127.0.0.1", port: 8080 }, upstream: null, startedAt: "2026-01-01T00:00:00Z", error: null, diverged: [],
    stats: { activeConnections: 2, totalConnections: 5, bytesFromClient: 100, bytesToClient: 900, refusedByPolicy: 0, droppedByLimit: 0, failedUpstream: 0, rejectedClients: 0, authFailures: 0 }, ...over,
  });

  it("records a session with its final counters and error code, with no destinations", () => {
    const h = new HistoryStore(openDatabase(":memory:"), "linux", () => "2026-01-01T01:00:00Z");
    h.onStatus(status({}));
    h.onStatus(status({ state: "ERROR", error: { code: "NETWORK_LOST", message: "x" } }));
    const [row] = h.recent();
    expect(row).toMatchObject({ id: "s1", platform: "linux", proxyEndpoint: "127.0.0.1:8080", state: "ERROR", errorCode: "NETWORK_LOST", bytesSent: 100, bytesReceived: 900 });
    h.onStatus(status({ state: "DISCONNECTED", sessionId: null }));
    expect(h.recent()).toHaveLength(1);
  });
});

describe("diagnoseUpstream", () => {
  const probe = async () => ({ port: (await startEcho()).port });

  it("reports unreachable with a phone hint", async () => {
    const r = await diagnoseUpstream({ type: "http", host: "127.0.0.1", port: await deadPort() }, { phone: true, timeoutMs: 1000 });
    expect(r).toMatchObject({ ok: false, code: "UNREACHABLE" });
    expect(r.hint).toMatch(/Wi-Fi/);
  });

  it("distinguishes bad login from success (HTTP and SOCKS5)", async () => {
    const echo = await startEcho();
    const target = { host: "probe.test", port: echo.port };
    const http = await startFakeHttpUpstream({ user: "u", pass: "p" });
    const strictProbe = { probe: target, timeoutMs: 2000 };
    // The probe host name is allowed by the default guard because it contains a dot; the fake upstream redirects it to loopback.
    expect((await diagnoseUpstream({ type: "http", host: "127.0.0.1", port: http.port, username: "u", password: "p" }, strictProbe)).code).toBe("OK");
    const bad = await diagnoseUpstream({ type: "http", host: "127.0.0.1", port: http.port, username: "u", password: "x" }, strictProbe);
    expect(bad).toMatchObject({ ok: false, code: "AUTH_FAILED" });
    expect(bad.steps.find((s) => s.name === "login")?.ok).toBe(false);
    const socks = await startFakeSocks5({ user: "a", pass: "b" });
    expect((await diagnoseUpstream({ type: "socks5", host: "127.0.0.1", port: socks.port, username: "a", password: "b" }, strictProbe)).ok).toBe(true);
    expect((await diagnoseUpstream({ type: "socks5", host: "127.0.0.1", port: socks.port, username: "a", password: "z" }, strictProbe)).code).toBe("AUTH_FAILED");
    await Promise.all([http.close(), socks.close(), echo.close()]);
    void probe;
  });
});
