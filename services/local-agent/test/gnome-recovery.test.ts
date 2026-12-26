import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execGsettings, formatStringArray, GnomeProxyAdapter, parseStringArray } from "../src/adapters/linux/gnome-proxy.js";
import { RecoveryStore, restoreSettings, type RecoveryState } from "../src/recovery/recovery.js";

let dir: string;
let env: NodeJS.ProcessEnv;
let adapter: GnomeProxyAdapter;
let store: RecoveryStore;
const gs = (env: NodeJS.ProcessEnv) => execGsettings(env);

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "sp-gs-"));
  // keyfile backend in a temp dir: the real desktop settings are never touched.
  env = { ...process.env, GSETTINGS_BACKEND: "keyfile", XDG_CONFIG_HOME: dir, XDG_CURRENT_DESKTOP: "ubuntu:GNOME" };
  adapter = new GnomeProxyAdapter(gs(env), env);
  store = new RecoveryStore(path.join(dir, "state.json"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

async function connect(endpoint = { host: "127.0.0.1", port: 8080 }): Promise<RecoveryState> {
  const backup = await adapter.snapshot();
  const applied = adapter.plan(backup, endpoint);
  const state: RecoveryState = {
    version: 1, sessionId: "s1", adapter: "gnome", startedAt: "now", phase: "applying", proxy: endpoint, backup, applied,
  };
  await store.create(state);
  await adapter.apply(applied);
  return state;
}

const get = (schema: string, key: string) => gs(env)(["get", schema, key]);

describe("variant helpers", () => {
  it("round-trips string arrays", () => {
    expect(parseStringArray("['a', 'b c', 'it\\'s']")).toEqual(["a", "b c", "it's"]);
    expect(parseStringArray(formatStringArray(["x", "it's"]))).toEqual(["x", "it's"]);
    expect(formatStringArray([])).toBe("@as []");
  });
});

describe.skipIf(process.platform !== "linux")("GnomeProxyAdapter", () => {
  it("reports capabilities, and unsupported desktops", async () => {
    expect((await adapter.capabilities()).supported).toBe(true);
    const kde = new GnomeProxyAdapter(gs(env), { ...env, XDG_CURRENT_DESKTOP: "KDE" });
    const caps = await kde.capabilities();
    expect(caps.supported).toBe(false);
    expect(caps.reason).toMatch(/GNOME/);
  });

  it("plans mode manual, loopback endpoint, and keeps ignore list entries", async () => {
    await gs(env)(["set", "org.gnome.system.proxy", "ignore-hosts", "['corp.example', 'localhost']"]);
    const changes = adapter.plan(await adapter.snapshot(), { host: "127.0.0.1", port: 8123 });
    const to = Object.fromEntries(changes.map((c) => [`${c.schema}:${c.key}`, c.to]));
    expect(to["org.gnome.system.proxy:mode"]).toBe("'manual'");
    expect(to["org.gnome.system.proxy.http:port"]).toBe("8123");
    const ignore = parseStringArray(to["org.gnome.system.proxy:ignore-hosts"]!);
    expect(ignore.slice(0, 2)).toEqual(["corp.example", "localhost"]);
    for (const h of ["127.0.0.0/8", "::1", "192.168.0.0/16", "10.0.0.0/8", "169.254.0.0/16"]) expect(ignore).toContain(h);
  });

  it("applies and reads back the new settings", async () => {
    await connect({ host: "127.0.0.1", port: 8123 });
    expect(await get("org.gnome.system.proxy", "mode")).toBe("'manual'");
    expect(await get("org.gnome.system.proxy.https", "port")).toBe("8123");
  });
});

describe.skipIf(process.platform !== "linux")("restore", () => {
  it("restores the exact previous settings, including PAC mode and ignore list", async () => {
    const run = gs(env);
    await run(["set", "org.gnome.system.proxy", "mode", "'auto'"]);
    await run(["set", "org.gnome.system.proxy", "autoconfig-url", "'http://pac.example/proxy.pac'"]);
    await run(["set", "org.gnome.system.proxy.http", "host", "'old.example'"]);
    await run(["set", "org.gnome.system.proxy", "ignore-hosts", "['custom.example']"]);
    const before = await adapter.snapshot();
    await connect();
    expect(await get("org.gnome.system.proxy", "mode")).toBe("'manual'");
    expect(await restoreSettings(adapter, store)).toEqual({ status: "restored", keys: expect.any(Number) });
    expect(await adapter.snapshot()).toEqual(before);
    expect(await store.load()).toBeNull();
  });

  it("is safe to run repeatedly", async () => {
    await connect();
    await restoreSettings(adapter, store);
    expect(await restoreSettings(adapter, store)).toEqual({ status: "nothing" });
  });

  it("never overwrites the first backup with its own values", async () => {
    await connect();
    await expect(store.create({ ...(await store.load())!, backup: [] })).rejects.toThrow(/not been restored/);
    expect((await store.load())!.backup.length).toBeGreaterThan(5);
  });

  it("enters recovery-required if the user changed a key afterwards, and restores with force", async () => {
    const before = await adapter.snapshot();
    await connect();
    await gs(env)(["set", "org.gnome.system.proxy.http", "host", "'user-changed.example'"]);
    const out = await restoreSettings(adapter, store);
    expect(out).toMatchObject({ status: "recovery-required" });
    expect(await get("org.gnome.system.proxy.http", "host")).toBe("'user-changed.example'");
    expect(await store.load()).not.toBeNull();
    expect((await restoreSettings(adapter, store, { force: true })).status).toBe("restored");
    expect(await adapter.snapshot()).toEqual(before);
  });

  it("recovers from a crash in the middle of applying (partial changes)", async () => {
    const before = await adapter.snapshot();
    const backup = before;
    const applied = adapter.plan(backup, { host: "127.0.0.1", port: 8080 });
    await store.create({ version: 1, sessionId: "s", adapter: "gnome", startedAt: "", phase: "applying", proxy: { host: "127.0.0.1", port: 8080 }, backup, applied });
    await adapter.apply(applied.slice(0, 3));
    expect((await restoreSettings(adapter, store)).status).toBe("restored");
    expect(await adapter.snapshot()).toEqual(before);
  });
});
