#!/usr/bin/env node
import { spawn } from "node:child_process";
import { openUrl } from "../util/open.js";
import path from "node:path";
import { AuthService } from "../auth/auth.js";
import { DASHBOARD_PORT } from "../config.js";
import { createSystemProxyAdapter } from "../adapters/index.js";
import { RecoveryStore, restoreSettings } from "../recovery/recovery.js";
import { resolvePaths } from "../util/fs.js";
import { runWatchdog } from "./watchdog.js";


/** Works without the agent or dashboard, and is safe to run repeatedly. */
async function restore(force: boolean): Promise<number> {
  const paths = resolvePaths();
  const outcome = await restoreSettings(createSystemProxyAdapter({ skipDesktopCheck: true }), new RecoveryStore(paths.stateFile), { force });
  switch (outcome.status) {
    case "nothing":
      console.log("Nothing to restore.");
      return 0;
    case "restored":
      console.log(`Restored ${outcome.keys} proxy settings.`);
      return 0;
    case "recovery-required":
      console.error(`Your proxy settings changed after Smart Proxy set them (${outcome.diverged.join(", ")}). Nothing was overwritten. Run "smartproxy restore --force" to restore the original settings.`);
      return 2;
    case "failed":
      console.error(`Restore failed: ${outcome.error}`);
      return 1;
  }
}

async function health(): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${DASHBOARD_PORT}/api/v1/health`, { signal: AbortSignal.timeout(2000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function open(): Promise<number> {
  const paths = resolvePaths();
  if (!(await health())) {
    // Linux starts the agent through its systemd user unit. Windows and macOS start it from their launcher/LaunchAgent.
    if (process.platform === "linux") spawn("systemctl", ["--user", "start", "smartproxy.service"], { stdio: "ignore" }).unref();
    for (let i = 0; i < 40 && !(await health()); i++) await new Promise((r) => setTimeout(r, 250));
    if (!(await health())) {
      console.error("The Smart Proxy agent is not running. Try: systemctl --user status smartproxy (Linux)");
      return 1;
    }
  }
  const token = (await AuthService.readAdminToken(paths.adminTokenFile)).trim();
  const res = await fetch(`http://127.0.0.1:${DASHBOARD_PORT}/api/v1/auth/pairing`, { method: "POST", headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) {
    console.error(`Could not sign in to the dashboard (HTTP ${res.status}).`);
    return 1;
  }
  const { code } = (await res.json()) as { code: string };
  const url = `http://127.0.0.1:${DASHBOARD_PORT}/#code=${code}`;
  if (process.argv.includes("--print-url")) console.log(url);
  else openUrl(url);
  return 0;
}

async function status(): Promise<number> {
  const ok = await health();
  console.log(ok ? "Agent: running" : "Agent: not running");
  return ok ? 0 : 1;
}

const [cmd, ...rest] = process.argv.slice(2);
switch (cmd) {
  case "start":
    {
      // node:sqlite is experimental in Node 22 and prints a warning; keep the journal clean. Loaded lazily so restore/status/open stay fast.
      const emit = process.emitWarning.bind(process);
      process.emitWarning = ((w: string | Error, ...rest: unknown[]) =>
        (typeof w === "string" ? w : w.message).includes("SQLite") ? undefined : (emit as (...a: unknown[]) => void)(w, ...rest)) as typeof process.emitWarning;
      const { startAgent } = await import("../app.js");
      await startAgent();
    }
    break;
  case "restore":
    process.exit(await restore(rest.includes("--force")));
    break;
  case "open":
    process.exit(await open());
    break;
  case "watchdog":
    process.exit(await runWatchdog());
    break;
  case "status":
    process.exit(await status());
    break;
  default:
    console.error("Usage: smartproxy <start | restore [--force] | open [--print-url] | status | watchdog>");
    process.exit(64);
}
