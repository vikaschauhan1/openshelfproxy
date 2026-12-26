export interface SettingValue {
  schema: string;
  key: string;
  /** GVariant text exactly as printed by `gsettings get`, so it can be passed back to `gsettings set`. */
  value: string;
}

export interface PlannedChange {
  schema: string;
  key: string;
  from: string;
  to: string;
}

export interface AdapterCapabilities {
  id: string;
  supported: boolean;
  desktop: string;
  /** Plain-language reason when unsupported. */
  reason?: string;
  /** Keys that administrators have locked. */
  locked: string[];
}

export interface ProxyEndpoint {
  host: string;
  port: number;
}

/** OS-specific system proxy access. Everything business logic needs from the OS lives behind this interface. */
export interface SystemProxyAdapter {
  readonly id: string;
  capabilities(): Promise<AdapterCapabilities>;
  /** Every key the adapter could change, with its current value. */
  snapshot(): Promise<SettingValue[]>;
  /** Pure: what applying the endpoint would change, given a snapshot. */
  plan(snapshot: SettingValue[], endpoint: ProxyEndpoint): PlannedChange[];
  apply(changes: PlannedChange[]): Promise<void>;
  /** Reads the current value of specific keys. */
  read(keys: { schema: string; key: string }[]): Promise<SettingValue[]>;
  /** Writes values back (used for restore). Non-mode keys first, mode last. */
  write(values: SettingValue[]): Promise<void>;
  /** True when the current values equal the expected ones. */
  matches(current: SettingValue, expected: string): boolean;
}
