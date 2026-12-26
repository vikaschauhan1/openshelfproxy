import { execFile, spawn } from "node:child_process";
import { z } from "zod";
import { readJsonFile, writePrivateFile } from "../util/fs.js";

export const hostSchema = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .regex(/^[A-Za-z0-9.:\-\[\]]+$/, "Host may only contain letters, digits, dots, dashes and colons.");

export const upstreamInputSchema = z.object({
  type: z.enum(["http", "socks5"]),
  host: hostSchema,
  port: z.number().int().min(1).max(65535),
  username: z.string().min(1).max(255).optional(),
  password: z.string().max(255).optional(),
});
export type UpstreamInput = z.infer<typeof upstreamInputSchema>;

export const settingsSchema = z.object({
  permissionGranted: z.boolean().default(false),
  allowSystemDnsFallback: z.boolean().default(false),
  preferredPort: z.number().int().min(1).max(65535).default(8080),
  autoReconnect: z.boolean().default(true),
  /** Preferred interface types when choosing where to share, first is best. */
  interfaceOrder: z.array(z.enum(["ethernet", "wifi", "usb", "other"])).min(1).default(["ethernet", "wifi", "usb"]),
  upstream: z
    .object({
      enabled: z.boolean(),
      type: z.enum(["http", "socks5"]),
      host: hostSchema,
      port: z.number().int().min(1).max(65535),
      username: z.string().optional(),
      /** Where the password lives in the secret store. Defaults to "upstream". */
      secretName: z.string().optional(),
      /** Set when the upstream was activated from a saved profile. */
      profileId: z.string().optional(),
    })
    .nullable()
    .default(null),
});
export type Settings = z.infer<typeof settingsSchema>;

export class SettingsStore {
  private value: Settings = settingsSchema.parse({});
  constructor(private readonly file: string) {}

  async load(): Promise<Settings> {
    const raw = await readJsonFile<unknown>(this.file).catch(() => null);
    const parsed = settingsSchema.safeParse(raw ?? {});
    this.value = parsed.success ? parsed.data : settingsSchema.parse({});
    return this.value;
  }

  get(): Settings {
    return this.value;
  }

  async update(patch: Partial<Settings>): Promise<Settings> {
    this.value = settingsSchema.parse({ ...this.value, ...patch });
    await writePrivateFile(this.file, JSON.stringify(this.value, null, 2));
    return this.value;
  }
}

export interface SecretStore {
  readonly persistent: boolean;
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  delete(name: string): Promise<void>;
}

/** Secret Service via `secret-tool`. The secret goes over stdin, never argv. */
export class SecretToolStore implements SecretStore {
  readonly persistent = true;

  static available(): Promise<boolean> {
    return new Promise((resolve) => {
      execFile("secret-tool", ["--version"], { timeout: 3000 }, (err) => resolve(!err || (err as NodeJS.ErrnoException).code !== "ENOENT"));
    });
  }

  private run(args: string[], stdin?: string): Promise<{ code: number; out: string }> {
    return new Promise((resolve) => {
      const child = spawn("secret-tool", args, { stdio: ["pipe", "pipe", "ignore"], timeout: 8000 });
      let out = "";
      child.stdout.on("data", (d) => (out += d));
      child.on("error", () => resolve({ code: 127, out: "" }));
      child.on("close", (code) => resolve({ code: code ?? 1, out }));
      child.stdin.on("error", () => {});
      child.stdin.end(stdin ?? "");
    });
  }

  async get(name: string): Promise<string | null> {
    const r = await this.run(["lookup", "service", "smart-proxy", "name", name]);
    return r.code === 0 && r.out.length > 0 ? r.out : null;
  }

  async set(name: string, value: string): Promise<void> {
    const r = await this.run(["store", "--label=Smart Proxy upstream password", "service", "smart-proxy", "name", name], value);
    if (r.code !== 0) throw new Error("Could not save the password in the system keyring.");
  }

  async delete(name: string): Promise<void> {
    await this.run(["clear", "service", "smart-proxy", "name", name]);
  }

  /** True only if a secret can really be written, read back and removed (a keyring session may be missing). */
  async verify(): Promise<boolean> {
    const name = `probe-${process.pid}`;
    try {
      await this.set(name, "ok");
      const ok = (await this.get(name)) === "ok";
      await this.delete(name);
      return ok;
    } catch {
      return false;
    }
  }
}

/** Fallback when no keyring is usable: the secret lives only as long as the agent. */
export class MemorySecretStore implements SecretStore {
  readonly persistent = false;
  private readonly map = new Map<string, string>();
  async get(name: string) {
    return this.map.get(name) ?? null;
  }
  async set(name: string, value: string) {
    this.map.set(name, value);
  }
  async delete(name: string) {
    this.map.delete(name);
  }
}

export async function createSecretStore(): Promise<SecretStore> {
  if (await SecretToolStore.available()) {
    const store = new SecretToolStore();
    if (await store.verify()) return store;
  }
  return new MemorySecretStore();
}
