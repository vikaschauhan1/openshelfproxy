import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import type { AdapterCapabilities, PlannedChange, SystemProxyAdapter } from "../adapters/types.js";
import type { Resolver } from "../dns/doh-resolver.js";
import { DirectDialer, type Dialer } from "../proxy/dialer.js";
import { HttpProxyEngine, type ProxyEngine, type ProxyStats } from "../proxy/engine.js";
import { probeConnect } from "../proxy/probe.js";
import { createUpstreamDialer, type UpstreamConfig } from "../proxy/upstream.js";
import { createPacDialer, discoverNetworkProxy } from "../network/discovery.js";
import { restoreSettings, type RecoveryState, type RecoveryStore } from "../recovery/recovery.js";
import type { SecretStore, SettingsStore } from "../settings/store.js";
import { retryWithBackoff, type BackoffOptions } from "../util/backoff.js";
import { nullLogger, type Logger } from "../util/logger.js";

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

export class SessionError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly httpStatus = 409,
  ) {
    super(message);
    this.name = "SessionError";
  }
}

export interface StatusView {
  state: SessionState;
  sessionId: string | null;
  proxy: { host: string; port: number } | null;
  upstream: { type: string; host: string; port: number } | null;
  startedAt: string | null;
  error: { code: string; message: string } | null;
  diverged: string[];
  stats: ProxyStats | null;
}

export interface PlanView {
  capabilities: AdapterCapabilities;
  permissionGranted: boolean;
  proxy: { host: string; port: number };
  changes: PlannedChange[];
}

export type ConnectResult = { status: "connected" } | { status: "permission-required"; plan: PlanView };

export interface SessionDeps {
  adapter: SystemProxyAdapter;
  recovery: RecoveryStore;
  settings: SettingsStore;
  secrets: SecretStore;
  resolver: Resolver;
  logger?: Logger;
  createEngine?: (dialer: Dialer, preferredPort: number) => ProxyEngine;
  /** End-to-end check done through the proxy before CONNECTED is reported. */
  probeTarget?: { host: string; port: number };
  dialerFactory?: (upstream: UpstreamConfig | null) => Dialer;
  /** Test hook for reconnect timing. */
  backoff?: BackoffOptions;
  /** How often to check that the proxy is still listening while connected. */
  watchdogMs?: number;
}

const LOOPBACK = "127.0.0.1";

export class SessionManager extends EventEmitter {
  private state: SessionState = "INITIALIZING";
  private sessionId: string | null = null;
  private proxy: { host: string; port: number } | null = null;
  private upstreamInfo: StatusView["upstream"] = null;
  private startedAt: string | null = null;
  private error: StatusView["error"] = null;
  private diverged: string[] = [];
  private engine: ProxyEngine | null = null;
  private busy = false;
  private abortRequested = false;
  private watchdog: NodeJS.Timeout | null = null;
  private sessionPassword: string | null = null;
  private readonly log: Logger;

  constructor(private readonly deps: SessionDeps) {
    super();
    this.log = deps.logger ?? nullLogger;
  }

  status(): StatusView {
    return {
      state: this.state,
      sessionId: this.sessionId,
      proxy: this.proxy,
      upstream: this.upstreamInfo,
      startedAt: this.startedAt,
      error: this.error,
      diverged: this.diverged,
      stats: this.engine?.stats() ?? null,
    };
  }

  private set(state: SessionState): void {
    this.state = state;
    this.log.info("state", { state });
    this.emit("status", this.status());
  }

  /** Called once at startup: restores anything a previous run left behind. */
  async init(): Promise<void> {
    const outcome = await restoreSettings(this.deps.adapter, this.deps.recovery);
    if (outcome.status === "recovery-required") {
      this.diverged = outcome.diverged;
      this.error = { code: "RECOVERY_REQUIRED", message: "Your proxy settings were changed after Smart Proxy last ran, so they were not overwritten." };
      this.set("RECOVERY_REQUIRED");
    } else if (outcome.status === "failed") {
      this.error = { code: "RESTORE_FAILED", message: outcome.error };
      this.set("RECOVERY_REQUIRED");
    } else {
      this.set("DISCONNECTED");
    }
  }

  async capabilities(): Promise<AdapterCapabilities> {
    return this.deps.adapter.capabilities();
  }

  async plan(): Promise<PlanView> {
    const capabilities = await this.deps.adapter.capabilities();
    const proxy = { host: LOOPBACK, port: this.deps.settings.get().preferredPort };
    const changes = capabilities.supported ? this.deps.adapter.plan(await this.deps.adapter.snapshot(), proxy) : [];
    return { capabilities, permissionGranted: this.deps.settings.get().permissionGranted, proxy, changes };
  }

  async connect(opts: { approve?: boolean; upstreamPassword?: string; mode?: "local" | "discover"; pacUrl?: string } = {}): Promise<ConnectResult> {
    if (this.busy || (this.state !== "DISCONNECTED" && this.state !== "ERROR")) {
      throw new SessionError("INVALID_STATE", `Cannot connect while the state is ${this.state}.`);
    }
    this.busy = true;
    this.abortRequested = false;
    try {
      this.error = null;
      const plan = await this.plan();
      if (!plan.capabilities.supported) {
        throw new SessionError("UNSUPPORTED", plan.capabilities.reason ?? "System proxy settings are not supported here.");
      }
      if (!plan.permissionGranted) {
        if (!opts.approve) {
          this.set("WAITING_FOR_PERMISSION");
          this.set("DISCONNECTED");
          return { status: "permission-required", plan };
        }
        await this.deps.settings.update({ permissionGranted: true });
      }
      await this.runConnect(opts.upstreamPassword, opts.mode, opts.pacUrl);
      return { status: "connected" };
    } catch (err) {
      const e = err instanceof SessionError ? err : new SessionError("CONNECT_FAILED", (err as Error).message, 500);
      this.error = { code: e.code, message: e.message };
      if ((this.state as SessionState) !== "RECOVERY_REQUIRED") this.set("ERROR");
      throw e;
    } finally {
      this.busy = false;
    }
  }

  private checkAbort(): void {
    if (this.abortRequested) throw new SessionError("CANCELLED", "Connection was cancelled.");
  }

  async buildDialer(passwordOverride?: string, mode?: "local" | "discover", pacUrl?: string): Promise<{ dialer: Dialer; info: StatusView["upstream"] }> {
    if (mode === "discover") {
      const res = await discoverNetworkProxy(pacUrl);
      if (!res.found) {
        throw new SessionError(res.code, res.message, 400);
      }
      const first = res.sampleProxies[0]!;
      return {
        dialer: createPacDialer(res.pacScript),
        info: { type: `pac (${first.type})`, host: first.host, port: first.port },
      };
    }
    const s = this.deps.settings.get();
    const up = s.upstream?.enabled ? s.upstream : null;
    if (!up) return { dialer: this.deps.dialerFactory?.(null) ?? new DirectDialer(this.deps.resolver), info: null };
    let password: string | undefined;
    if (up.username !== undefined) {
      password = passwordOverride ?? this.sessionPassword ?? (await this.deps.secrets.get(up.secretName ?? "upstream")) ?? undefined;
      if (password === undefined) {
        throw new SessionError("UPSTREAM_PASSWORD_REQUIRED", "Enter the upstream proxy password to connect.", 400);
      }
      this.sessionPassword = password;
    }
    const config: UpstreamConfig = { type: up.type, host: up.host, port: up.port, username: up.username, password };
    return {
      dialer: this.deps.dialerFactory?.(config) ?? createUpstreamDialer(config),
      info: { type: up.type, host: up.host, port: up.port },
    };
  }

  private async runConnect(passwordOverride?: string, mode?: "local" | "discover", pacUrl?: string): Promise<void> {
    const { adapter, recovery, settings } = this.deps;
    let applied = false;
    try {
      this.set("STARTING_PROXY");
      const { dialer, info } = await this.buildDialer(passwordOverride, mode, pacUrl);
      this.checkAbort();
      const engine = (this.deps.createEngine ?? ((d, p) => new HttpProxyEngine({ dialer: d, preferredPort: p, logger: this.log })))(
        dialer,
        settings.get().preferredPort,
      );
      const proxy = await engine.start();
      this.engine = engine;
      this.proxy = proxy;
      this.upstreamInfo = info;
      this.checkAbort();

      this.set("BACKING_UP_CONFIGURATION");
      const backup = await adapter.snapshot();
      const changes = adapter.plan(backup, proxy);
      this.sessionId = randomUUID();
      const state: RecoveryState = {
        version: 1,
        sessionId: this.sessionId,
        adapter: adapter.id,
        startedAt: new Date().toISOString(),
        phase: "applying",
        proxy,
        backup,
        applied: changes,
      };
      // Written before the first change so even a crash mid-apply can be undone.
      await recovery.create(state);
      applied = true;
      this.checkAbort();

      this.set("CONFIGURING_SYSTEM_PROXY");
      await adapter.apply(changes);
      const wanted = new Map(changes.map((c) => [`${c.schema} ${c.key}`, c.to]));
      let wrong: { schema: string; key: string; value: string }[] = [];
      // Some systems apply a change a moment after the command returns, so read back a few times before giving up.
      for (let attempt = 0; attempt < 4; attempt++) {
        const after = await adapter.read(changes.map((c) => ({ schema: c.schema, key: c.key })));
        wrong = after.filter((cur) => !adapter.matches(cur, wanted.get(`${cur.schema} ${cur.key}`)!));
        if (wrong.length === 0) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      if (wrong.length > 0) {
        // Settings values are not secrets (addresses, ports, flags); naming them makes a platform bug diagnosable.
        this.log.warn("system proxy verification failed", {
          mismatches: wrong.map((w) => ({ key: w.key, expected: wanted.get(`${w.schema} ${w.key}`), actual: w.value })),
        });
        throw new SessionError("VERIFY_FAILED", `The system did not accept the new proxy settings (${wrong.map((w) => w.key).join(", ")}).`, 500);
      }
      this.checkAbort();

      this.set("VALIDATING_PROXY");
      const target = this.deps.probeTarget ?? { host: "1.1.1.1", port: 443 };
      const probe = await probeConnect(proxy, target.host, target.port, 12_000);
      if (!probe.ok) {
        throw new SessionError(
          info ? "UPSTREAM_FAILED" : "NO_INTERNET",
          info
            ? "The upstream proxy could not reach the internet, so Smart Proxy did not connect. It never falls back to a direct connection."
            : "Smart Proxy could not reach the internet through its own proxy. Check your internet connection.",
          502,
        );
      }
      this.checkAbort();

      await recovery.update({ ...state, phase: "active" });
      this.startedAt = state.startedAt;
      this.startWatchdog();
      this.set("CONNECTED");
    } catch (err) {
      await this.rollback(applied);
      throw err;
    }
  }

  /** Undoes a failed or cancelled attempt: restore settings, stop the proxy. */
  private async rollback(settingsTouched: boolean): Promise<void> {
    this.stopWatchdog();
    if (settingsTouched) {
      const outcome = await restoreSettings(this.deps.adapter, this.deps.recovery);
      if (outcome.status === "recovery-required" || outcome.status === "failed") {
        this.diverged = outcome.status === "recovery-required" ? outcome.diverged : [];
        this.state = "RECOVERY_REQUIRED";
        this.error = { code: "RECOVERY_REQUIRED", message: "Settings could not be restored safely. Use Recovery in the dashboard." };
        this.emit("status", this.status());
      }
    }
    await this.stopEngine();
    this.sessionId = null;
    this.proxy = null;
    this.upstreamInfo = null;
    this.startedAt = null;
  }

  private async stopEngine(): Promise<void> {
    const e = this.engine;
    this.engine = null;
    await e?.stop();
  }

  async disconnect(): Promise<void> {
    if (this.busy && this.state !== "CONNECTED") {
      this.abortRequested = true;
      return;
    }
    if (this.state === "RECOVERY_REQUIRED") throw new SessionError("INVALID_STATE", "Use Recovery to restore your settings.");
    if (this.state === "DISCONNECTED") return;
    this.busy = true;
    try {
      this.set("DISCONNECTING");
      this.stopWatchdog();
      await this.stopEngine();
      this.set("RESTORING_CONFIGURATION");
      const outcome = await restoreSettings(this.deps.adapter, this.deps.recovery);
      this.proxy = null;
      this.upstreamInfo = null;
      this.sessionId = null;
      this.startedAt = null;
      if (outcome.status === "recovery-required") {
        this.diverged = outcome.diverged;
        this.error = { code: "RECOVERY_REQUIRED", message: "Your proxy settings were changed while connected, so they were not overwritten." };
        this.set("RECOVERY_REQUIRED");
      } else if (outcome.status === "failed") {
        this.error = { code: "RESTORE_FAILED", message: outcome.error };
        this.set("RECOVERY_REQUIRED");
      } else {
        this.error = null;
        this.sessionPassword = null;
        this.set("DISCONNECTED");
      }
    } finally {
      this.busy = false;
    }
  }

  /**
   * Re-checks that traffic still flows through the proxy, e.g. after the network changed or the upstream dropped.
   * Retries with bounded exponential backoff. If it cannot recover, settings are restored and an error is shown;
   * it never leaves a broken proxy setting behind.
   */
  async reconnect(reason: string): Promise<boolean> {
    if (this.state !== "CONNECTED" || this.busy || !this.proxy) return this.state === "CONNECTED";
    const proxy = this.proxy;
    this.busy = true;
    this.log.info("revalidating", { reason });
    this.set("RECONNECTING");
    const target = this.deps.probeTarget ?? { host: "1.1.1.1", port: 443 };
    const auto = this.deps.settings.get().autoReconnect;
    const ok = await retryWithBackoff(async () => (await probeConnect(proxy, target.host, target.port, 8000)).ok, {
      maxAttempts: auto ? 6 : 1,
      shouldStop: () => this.abortRequested,
      ...this.deps.backoff,
    });
    this.busy = false;
    if ((this.state as SessionState) !== "RECONNECTING") return false;
    if (this.abortRequested) {
      // The user clicked Disconnect while we were retrying: a normal disconnect, not an error.
      this.abortRequested = false;
      this.state = "CONNECTED";
      await this.disconnect();
      return false;
    }
    if (ok) {
      this.error = null;
      this.set("CONNECTED");
      return true;
    }
    this.state = "CONNECTED";
    await this.disconnect();
    this.error = {
      code: this.upstreamInfo ? "UPSTREAM_LOST" : "NETWORK_LOST",
      message: "The connection could not be restored, so your previous proxy settings were put back. Check your network and click Connect.",
    };
    this.set("ERROR");
    return false;
  }

  /** Called by the network monitor. Only matters while connected. */
  async handleNetworkChange(): Promise<void> {
    if (this.state === "CONNECTED") await this.reconnect("network changed");
  }

  /** Recovery flow: `force` restores the original backup even though settings changed since. */
  async recover(force: boolean): Promise<void> {
    if (this.state !== "RECOVERY_REQUIRED") throw new SessionError("INVALID_STATE", "Nothing needs recovery.");
    this.set("RESTORING_CONFIGURATION");
    const outcome = await restoreSettings(this.deps.adapter, this.deps.recovery, { force });
    if (outcome.status === "recovery-required") {
      this.diverged = outcome.diverged;
      this.set("RECOVERY_REQUIRED");
    } else if (outcome.status === "failed") {
      this.error = { code: "RESTORE_FAILED", message: outcome.error };
      this.set("RECOVERY_REQUIRED");
    } else {
      this.error = null;
      this.diverged = [];
      this.set("DISCONNECTED");
    }
  }

  /** Keeps the dashboard honest: if the proxy dies while CONNECTED, restore settings and report an error. */
  private startWatchdog(): void {
    this.watchdog = setInterval(() => {
      if (this.state === "CONNECTED" && this.engine && !this.engine.listening) {
        void this.disconnect().then(() => {
          this.error = { code: "PROXY_STOPPED", message: "The proxy stopped unexpectedly. Your previous settings were restored." };
          this.set("ERROR");
        });
      }
    }, this.deps.watchdogMs ?? 2000);
    this.watchdog.unref();
  }

  private stopWatchdog(): void {
    if (this.watchdog) clearInterval(this.watchdog);
    this.watchdog = null;
  }

  /** Graceful shutdown: always leave the system as we found it. */
  async shutdown(): Promise<void> {
    if (this.busy && this.state !== "CONNECTED") {
      this.abortRequested = true;
      for (let i = 0; i < 150 && this.busy; i++) await new Promise((r) => setTimeout(r, 100));
    }
    if (this.state !== "DISCONNECTED" && this.state !== "RECOVERY_REQUIRED") await this.disconnect().catch(() => {});
    await this.stopEngine();
  }
}
