import { createSystemProxyAdapter } from "../adapters/index.js";
import { RecoveryStore, restoreSettings, type RestoreOutcome } from "../recovery/recovery.js";
import { readJsonFile, resolvePaths } from "../util/fs.js";

export interface WatchdogDeps {
  health(): Promise<boolean>;
  stateExists(): Promise<boolean>;
  restore(): Promise<RestoreOutcome>;
  now(): number;
  log(message: string): void;
}

export interface WatchdogState {
  downSince: number | null;
  lastAttempt: number | null;
}

export const DOWN_GRACE_MS = 3000;
export const RETRY_MS = 10_000;

export function newWatchdogState(): WatchdogState {
  return { downSince: null, lastAttempt: null };
}

/** One poll. Restores only when the agent has been down longer than the grace period and a recovery state exists. */
export async function watchdogTick(deps: WatchdogDeps, st: WatchdogState): Promise<"healthy" | "waiting" | "restored" | "idle" | "retry-later"> {
  if (await deps.health()) {
    st.downSince = null;
    st.lastAttempt = null;
    return "healthy";
  }
  const now = deps.now();
  st.downSince ??= now;
  if (now - st.downSince <= DOWN_GRACE_MS) return "waiting";
  if (!(await deps.stateExists())) return "idle";
  if (st.lastAttempt !== null && now - st.lastAttempt < RETRY_MS) return "retry-later";
  st.lastAttempt = now;
  const outcome = await deps.restore();
  switch (outcome.status) {
    case "restored":
      deps.log(`Agent down: restored ${outcome.keys} proxy settings.`);
      return "restored";
    case "nothing":
      return "idle";
    case "recovery-required":
      // Never overwrite the user's own changes automatically.
      deps.log(`Agent down: proxy settings changed by someone else (${outcome.diverged.join(", ")}); not restoring. Run "smartproxy restore --force".`);
      return "retry-later";
    case "failed":
      deps.log(`Agent down: restore failed: ${outcome.error}`);
      return "retry-later";
  }
}

/** Polls until SIGINT/SIGTERM. Intended for Windows and macOS, which have no systemd ExecStopPost. */
export async function runWatchdog(): Promise<number> {
  const paths = resolvePaths();
  const port = process.env.SMARTPROXY_DASHBOARD_PORT || 8765;
  const store = new RecoveryStore(paths.stateFile);
  const deps: WatchdogDeps = {
    health: async () => {
      try {
        return (await fetch(`http://127.0.0.1:${port}/api/v1/health`, { signal: AbortSignal.timeout(1000) })).ok;
      } catch {
        return false;
      }
    },
    stateExists: async () => (await readJsonFile<unknown>(paths.stateFile).catch(() => ({}))) !== null,
    restore: () => restoreSettings(createSystemProxyAdapter({ skipDesktopCheck: true }), store),
    now: () => Date.now(),
    log: (m) => console.error(m),
  };
  const st = newWatchdogState();
  let stop = false;
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => (stop = true));
  while (!stop) {
    try {
      await watchdogTick(deps, st);
    } catch (err) {
      deps.log(`Watchdog error: ${(err as Error).message}`);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return 0;
}
