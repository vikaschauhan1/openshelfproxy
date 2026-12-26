import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSystemProxyAdapter } from "./adapters/index.js";
import { DASHBOARD_PORT } from "./config.js";
import { buildServer } from "./api/server.js";
import { AuthService } from "./auth/auth.js";
import { DEFAULT_DOH_ENDPOINTS, DohResolver } from "./dns/doh-resolver.js";
import { listInterfaces } from "./network/interfaces.js";
import { NetworkMonitor } from "./network/monitor.js";
import { openDatabase } from "./profiles/db.js";
import { HistoryStore } from "./profiles/history.js";
import { ProfileStore } from "./profiles/store.js";
import { RecoveryStore } from "./recovery/recovery.js";
import { SharingManager } from "./sharing/manager.js";
import { SessionManager } from "./sessions/manager.js";
import { createSecretStore, SettingsStore } from "./settings/store.js";
import { removeFile, resolvePaths } from "./util/fs.js";
import { createLogger } from "./util/logger.js";

const here = path.dirname(fileURLToPath(import.meta.url));

function version(): string {
  try {
    return (JSON.parse(readFileSync(path.join(here, "../package.json"), "utf8")) as { version: string }).version;
  } catch {
    return "0.0.0";
  }
}

export async function startAgent(): Promise<void> {
  const log = createLogger();
  const paths = resolvePaths();
  const settings = new SettingsStore(paths.settingsFile);
  await settings.load();
  const secrets = await createSecretStore();
  const resolver = new DohResolver({ endpoints: DEFAULT_DOH_ENDPOINTS, allowSystemDnsFallback: () => settings.get().allowSystemDnsFallback });
  const manager = new SessionManager({
    adapter: createSystemProxyAdapter(),
    recovery: new RecoveryStore(paths.stateFile),
    settings,
    secrets,
    resolver,
    logger: log,
  });
  await manager.init();

  const db = openDatabase(path.join(paths.configDir, "smart-proxy.db"));
  const profiles = new ProfileStore(db, secrets);
  const history = new HistoryStore(db);
  manager.on("status", (st) => {
    try {
      history.onStatus(st);
    } catch (err) {
      log.warn("history write failed", { message: (err as Error).message });
    }
  });
  const sharing = new SharingManager({
    dialer: async (pw) => (await manager.buildDialer(pw)).dialer,
    logger: log,
    typeOrder: () => settings.get().interfaceOrder,
  });
  const network = new NetworkMonitor(() => listInterfaces(settings.get().interfaceOrder));
  network.on("change", () => {
    void sharing.handleNetworkChange();
    void manager.handleNetworkChange();
  });
  network.start();

  const auth = new AuthService();
  await auth.writeAdminToken(paths.adminTokenFile);
  const staticDir = process.env.SMARTPROXY_DASHBOARD_DIR ?? path.resolve(here, "../../../apps/dashboard/dist");
  const app = await buildServer({ manager, settings, secrets, auth, logger: log, version: version(), getPort: () => DASHBOARD_PORT, staticDir, resolver, sharing, profiles, history, network });

  try {
    await app.listen({ host: "127.0.0.1", port: DASHBOARD_PORT });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EADDRINUSE") {
      log.error(`Port ${DASHBOARD_PORT} is already in use. Is Smart Proxy already running?`);
    } else {
      log.error("could not start the dashboard server", { message: (err as Error).message });
    }
    await manager.shutdown();
    process.exit(1);
  }
  log.info("dashboard ready", { url: `http://127.0.0.1:${DASHBOARD_PORT}` });

  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info("shutting down", { signal });
    network.stop();
    await sharing.stop();
    await manager.shutdown();
    await app.close();
    await removeFile(paths.adminTokenFile);
    process.exit(0);
  };
  process.on("SIGTERM", () => void stop("SIGTERM"));
  process.on("SIGINT", () => void stop("SIGINT"));
}

