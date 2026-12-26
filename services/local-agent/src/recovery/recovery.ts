import type { PlannedChange, SettingValue, SystemProxyAdapter } from "../adapters/types.js";
import { readJsonFile, removeFile, writePrivateFile } from "../util/fs.js";

export interface RecoveryState {
  version: 1;
  sessionId: string;
  adapter: string;
  startedAt: string;
  /** "applying" is persisted before the first system change, so a crash mid-apply is still recoverable. */
  phase: "applying" | "active";
  proxy: { host: string; port: number };
  /** Every key as it was before Smart Proxy touched anything. Never overwritten while a session is active. */
  backup: SettingValue[];
  /** The keys Smart Proxy changed and the values it wrote: the ownership record. */
  applied: PlannedChange[];
}

export class RecoveryStore {
  constructor(private readonly file: string) {}

  load(): Promise<RecoveryState | null> {
    return readJsonFile<RecoveryState>(this.file);
  }

  /** Refuses to replace an existing backup: the first backup is the only one that holds the user's real settings. */
  async create(state: RecoveryState): Promise<void> {
    if (await this.load()) throw new Error("A previous Smart Proxy session has not been restored yet.");
    await writePrivateFile(this.file, JSON.stringify(state, null, 2));
  }

  async update(state: RecoveryState): Promise<void> {
    await writePrivateFile(this.file, JSON.stringify(state, null, 2));
  }

  clear(): Promise<void> {
    return removeFile(this.file);
  }
}

export type RestoreOutcome =
  | { status: "nothing" }
  | { status: "restored"; keys: number }
  | { status: "recovery-required"; diverged: string[] }
  | { status: "failed"; error: string };

const keyId = (k: { schema: string; key: string }) => `${k.schema} ${k.key}`;

/**
 * Restores the keys Smart Proxy changed. If the user changed any of them afterwards (current value is neither what we
 * wrote nor the original), nothing is overwritten unless `force` is set. Safe to run repeatedly and without the agent.
 */
export async function restoreSettings(
  adapter: SystemProxyAdapter,
  store: RecoveryStore,
  opts: { force?: boolean } = {},
): Promise<RestoreOutcome> {
  const state = await store.load();
  if (!state) return { status: "nothing" };
  try {
    const keys = state.applied.map((a) => ({ schema: a.schema, key: a.key }));
    const current = await adapter.read(keys);
    const diverged: string[] = [];
    for (const cur of current) {
      const applied = state.applied.find((a) => keyId(a) === keyId(cur));
      const original = state.backup.find((b) => keyId(b) === keyId(cur));
      if (applied && !adapter.matches(cur, applied.to) && !(original && adapter.matches(cur, original.value))) {
        diverged.push(keyId(cur));
      }
    }
    if (diverged.length > 0 && !opts.force) return { status: "recovery-required", diverged };

    const toRestore: SettingValue[] = [];
    for (const a of state.applied) {
      const original = state.backup.find((b) => keyId(b) === keyId(a));
      if (original) toRestore.push(original);
    }
    await adapter.write(toRestore);
    const after = await adapter.read(keys);
    const bad = after.filter((cur) => {
      const original = state.backup.find((b) => keyId(b) === keyId(cur));
      return original ? !adapter.matches(cur, original.value) : false;
    });
    if (bad.length > 0) return { status: "failed", error: `Could not verify restoration of: ${bad.map(keyId).join(", ")}` };
    await store.clear();
    return { status: "restored", keys: toRestore.length };
  } catch (err) {
    return { status: "failed", error: (err as Error).message };
  }
}
