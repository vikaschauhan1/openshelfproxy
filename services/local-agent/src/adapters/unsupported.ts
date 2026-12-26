import type { AdapterCapabilities, PlannedChange, SettingValue, SystemProxyAdapter } from "./types.js";

/** Used where no system-proxy adapter exists. Reports itself unsupported and never changes anything. */
export class UnsupportedAdapter implements SystemProxyAdapter {
  readonly id = "unsupported";
  constructor(private readonly reason: string) {}
  async capabilities(): Promise<AdapterCapabilities> {
    return { id: this.id, supported: false, desktop: process.platform, reason: this.reason, locked: [] };
  }
  async snapshot(): Promise<SettingValue[]> {
    return [];
  }
  plan(): PlannedChange[] {
    return [];
  }
  async apply(): Promise<void> {}
  async read(): Promise<SettingValue[]> {
    return [];
  }
  async write(): Promise<void> {}
  matches(current: SettingValue, expected: string): boolean {
    return current.value === expected;
  }
}
