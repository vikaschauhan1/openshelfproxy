import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export interface AppPaths {
  configDir: string;
  stateDir: string;
  runtimeDir: string;
  settingsFile: string;
  stateFile: string;
  adminTokenFile: string;
  pidFile: string;
}

/**
 * Windows: %APPDATA%\\SmartProxy for config, %LOCALAPPDATA%\\SmartProxy for state and runtime files.
 * macOS: ~/Library/Application Support/SmartProxy, runtime files in ~/Library/Caches/SmartProxy.
 * File modes (0600/0700) are best effort on Windows, where chmod is a no-op: protection comes from the per-user profile ACLs.
 */
export function resolvePaths(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): AppPaths {
  if (platform === "win32") {
    const p = path.win32;
    const home = env.USERPROFILE ?? os.homedir();
    const configDir = p.join(env.APPDATA ?? p.join(home, "AppData", "Roaming"), "SmartProxy");
    const local = p.join(env.LOCALAPPDATA ?? p.join(home, "AppData", "Local"), "SmartProxy");
    return buildPaths(p, configDir, p.join(local, "state"), p.join(local, "run"));
  }
  if (platform === "darwin") {
    const home = env.HOME ?? os.homedir();
    const support = path.posix.join(home, "Library", "Application Support", "SmartProxy");
    return buildPaths(path.posix, support, path.posix.join(support, "state"), path.posix.join(home, "Library", "Caches", "SmartProxy", "run"));
  }
  const px = path.posix;
  const home = env.HOME ?? os.homedir();
  const configDir = px.join(env.XDG_CONFIG_HOME ?? px.join(home, ".config"), "smart-proxy");
  const stateDir = px.join(env.XDG_STATE_HOME ?? px.join(home, ".local", "state"), "smart-proxy");
  const runtimeBase = env.XDG_RUNTIME_DIR ?? px.join(os.tmpdir(), `smart-proxy-${os.userInfo().uid}`);
  const runtimeDir = env.XDG_RUNTIME_DIR ? px.join(runtimeBase, "smart-proxy") : runtimeBase;
  return buildPaths(px, configDir, stateDir, runtimeDir);
}

function buildPaths(p: path.PlatformPath, configDir: string, stateDir: string, runtimeDir: string): AppPaths {
  return {
    configDir,
    stateDir,
    runtimeDir,
    settingsFile: p.join(configDir, "settings.json"),
    stateFile: p.join(stateDir, "state.json"),
    adminTokenFile: p.join(runtimeDir, "admin-token"),
    pidFile: p.join(runtimeDir, "agent.pid"),
  };
}

export async function ensurePrivateDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
}

/** Writes via a temp file and rename so a crash never leaves a half-written file. Mode 0600. */
export async function writePrivateFile(file: string, content: string): Promise<void> {
  await ensurePrivateDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, content, { mode: 0o600 });
  await rename(tmp, file);
}

export async function readJsonFile<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

export async function removeFile(file: string): Promise<void> {
  await rm(file, { force: true });
}
