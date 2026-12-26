import { describe, expect, it } from "vitest";
import { resolvePaths } from "../src/util/fs.js";
import { DOWN_GRACE_MS, newWatchdogState, watchdogTick, type WatchdogDeps } from "../src/cli/watchdog.js";
import type { RestoreOutcome } from "../src/recovery/recovery.js";

describe("resolvePaths per platform", () => {
  it("keeps the Linux layout", () => {
    const p = resolvePaths({ HOME: "/home/u", XDG_RUNTIME_DIR: "/run/user/1000" }, "linux");
    expect(p.configDir).toBe("/home/u/.config/smart-proxy");
    expect(p.stateFile).toBe("/home/u/.local/state/smart-proxy/state.json");
    expect(p.runtimeDir).toBe("/run/user/1000/smart-proxy");
  });
  it("uses APPDATA and LOCALAPPDATA on Windows", () => {
    const p = resolvePaths({ APPDATA: "C:\\Users\\u\\AppData\\Roaming", LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local" }, "win32");
    expect(p.settingsFile).toBe("C:\\Users\\u\\AppData\\Roaming\\SmartProxy\\settings.json");
    expect(p.stateFile).toBe("C:\\Users\\u\\AppData\\Local\\SmartProxy\\state\\state.json");
    expect(p.adminTokenFile).toBe("C:\\Users\\u\\AppData\\Local\\SmartProxy\\run\\admin-token");
  });
  it("falls back to the profile directory on Windows", () => {
    expect(resolvePaths({ USERPROFILE: "C:\\Users\\u" }, "win32").configDir).toBe("C:\\Users\\u\\AppData\\Roaming\\SmartProxy");
  });
  it("uses Library on macOS", () => {
    const p = resolvePaths({ HOME: "/Users/u" }, "darwin");
    expect(p.configDir).toBe("/Users/u/Library/Application Support/SmartProxy");
    expect(p.stateFile).toBe("/Users/u/Library/Application Support/SmartProxy/state/state.json");
    expect(p.pidFile).toBe("/Users/u/Library/Caches/SmartProxy/run/agent.pid");
  });
});

function harness(opts: { healthy?: boolean; state?: boolean; outcome?: RestoreOutcome } = {}) {
  const h = { healthy: opts.healthy ?? false, state: opts.state ?? true, t: 0, restores: 0, logs: [] as string[], outcome: opts.outcome ?? ({ status: "restored", keys: 3 } as RestoreOutcome) };
  const deps: WatchdogDeps = {
    health: async () => h.healthy,
    stateExists: async () => h.state,
    restore: async () => { h.restores++; return h.outcome; },
    now: () => h.t,
    log: (m) => h.logs.push(m),
  };
  return { h, deps, st: newWatchdogState() };
}

describe("watchdogTick", () => {
  it("waits out the grace period before restoring", async () => {
    const { h, deps, st } = harness();
    expect(await watchdogTick(deps, st)).toBe("waiting");
    h.t = DOWN_GRACE_MS;
    expect(await watchdogTick(deps, st)).toBe("waiting");
    h.t = DOWN_GRACE_MS + 1;
    expect(await watchdogTick(deps, st)).toBe("restored");
    expect(h.restores).toBe(1);
  });
  it("does nothing while healthy, and a recovery resets the timer", async () => {
    const { h, deps, st } = harness();
    await watchdogTick(deps, st);
    h.healthy = true;
    h.t = 10_000;
    expect(await watchdogTick(deps, st)).toBe("healthy");
    h.healthy = false;
    h.t = 10_500;
    expect(await watchdogTick(deps, st)).toBe("waiting");
    expect(h.restores).toBe(0);
  });
  it("does not restore when there is no state file", async () => {
    const { h, deps, st } = harness({ state: false });
    await watchdogTick(deps, st);
    h.t = 10_000;
    expect(await watchdogTick(deps, st)).toBe("idle");
    expect(h.restores).toBe(0);
  });
  it("throttles retries after a failed restore and never forces", async () => {
    const { h, deps, st } = harness({ outcome: { status: "failed", error: "boom" } });
    await watchdogTick(deps, st);
    h.t = 5000;
    expect(await watchdogTick(deps, st)).toBe("retry-later");
    h.t = 6000;
    expect(await watchdogTick(deps, st)).toBe("retry-later");
    expect(h.restores).toBe(1);
    h.t = 16_000;
    await watchdogTick(deps, st);
    expect(h.restores).toBe(2);
  });
  it("logs and leaves diverged settings alone", async () => {
    const { h, deps, st } = harness({ outcome: { status: "recovery-required", diverged: ["a b"] } });
    await watchdogTick(deps, st);
    h.t = 5000;
    await watchdogTick(deps, st);
    expect(h.logs[0]).toMatch(/not restoring/);
  });
});
