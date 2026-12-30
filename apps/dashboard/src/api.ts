export type SessionState =
  | "INITIALIZING"
  | "DISCONNECTED"
  | "STARTING_PROXY"
  | "BACKING_UP_CONFIGURATION"
  | "WAITING_FOR_PERMISSION"
  | "CONFIGURING_SYSTEM_PROXY"
  | "VALIDATING_PROXY"
  | "CONNECTED"
  | "RECONNECTING"
  | "DISCONNECTING"
  | "RESTORING_CONFIGURATION"
  | "ERROR"
  | "RECOVERY_REQUIRED";

export interface Stats {
  activeConnections: number;
  totalConnections: number;
  bytesFromClient: number;
  bytesToClient: number;
  refusedByPolicy: number;
  droppedByLimit: number;
  failedUpstream: number;
}

export interface Status {
  state: SessionState;
  sessionId: string | null;
  proxy: { host: string; port: number } | null;
  upstream: { type: string; host: string; port: number } | null;
  startedAt: string | null;
  error: { code: string; message: string } | null;
  diverged: string[];
  stats: Stats | null;
}

export interface PlannedChange {
  schema: string;
  key: string;
  from: string;
  to: string;
}

export interface Plan {
  capabilities: { supported: boolean; reason?: string; desktop: string };
  permissionGranted: boolean;
  proxy: { host: string; port: number };
  changes: PlannedChange[];
}

export interface Settings {
  permissionGranted: boolean;
  allowSystemDnsFallback: boolean;
  preferredPort: number;
  autoReconnect: boolean;
  interfacePreference: "ethernet" | "wifi" | "usb";
  upstream: { enabled: boolean; type: "http" | "socks5"; host: string; port: number; username?: string; profileId?: string } | null;
  passwordStorage: "keyring" | "session-only";
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly body?: unknown,
  ) {
    super(message);
  }
}

export async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/v1${url}`, {
    method,
    credentials: "same-origin",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) throw new ApiError(res.status, json.error?.code ?? "ERROR", json.error?.message ?? "Request failed.", json);
  return json as T;
}

/** Trades the one-time code in the URL fragment for a session cookie, then removes the fragment. */
export async function signInFromFragment(): Promise<void> {
  const m = /[#&]code=([A-Za-z0-9_-]+)/.exec(window.location.hash);
  if (!m) return;
  window.history.replaceState(null, "", window.location.pathname);
  await api("POST", "/auth/exchange", { code: m[1] });
}

export interface DiscoverResult {
  found: boolean;
  source?: string;
  pacUrl?: string;
  sampleProxies?: Array<{ type: string; host: string; port: number }>;
  code?: string;
  message?: string;
}

export function discoverNetworkProxy(pacUrl?: string): Promise<DiscoverResult> {
  return api<DiscoverResult>("POST", "/api/v1/network/discover", pacUrl ? { pacUrl } : {});
}

export interface NetInterface {
  name: string;
  type: string;
  address: string;
  cidr: string;
  isPrivate: boolean;
  isDefaultRoute: boolean;
}

export interface Client {
  id: string;
  address: string;
  authenticated: boolean;
  approved: boolean;
  connections: number;
  bytesFromClient: number;
  bytesToClient: number;
  lastSeen: string;
  revoked: boolean;
}

export interface SharingStatus {
  state: "STOPPED" | "STARTING" | "RUNNING" | "REBINDING" | "ERROR";
  protocol: "http" | "socks5" | null;
  interface: { name: string; type: string; address: string; cidr: string } | null;
  endpoint: { host: string; port: number } | null;
  setupUrl: string | null;
  approvedDevice: string | null;
  clients: Client[];
  stats: Stats | null;
  error: { code: string; message: string } | null;
  reachability: { checked: boolean; reachableOnThisComputer: boolean; note: string } | null;
  warnings: string[];
}

export interface Profile {
  id: string;
  name: string;
  kind: "existing" | "phone";
  protocol: "http" | "socks5";
  host: string;
  port: number;
  authEnabled: boolean;
  username: string | null;
  hasPassword: boolean;
  notes: string | null;
}

export interface Diagnosis {
  ok: boolean;
  code: string;
  message: string;
  steps: { name: string; ok: boolean; message: string }[];
  hint?: string;
}

export const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
