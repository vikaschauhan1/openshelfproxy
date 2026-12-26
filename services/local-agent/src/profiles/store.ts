import { randomUUID } from "node:crypto";
import { z } from "zod";
import { hostSchema, type SecretStore } from "../settings/store.js";
import type { Db } from "./db.js";

export const profileInputSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    kind: z.enum(["existing", "phone"]).default("existing"),
    protocol: z.enum(["http", "socks5"]),
    host: hostSchema,
    port: z.number().int().min(1).max(65535),
    username: z.string().min(1).max(255).optional(),
    /** Stored in the system keyring (or memory). Omit to keep the saved one. */
    password: z.string().max(255).optional(),
    clearPassword: z.boolean().optional(),
    notes: z.string().max(500).optional(),
  })
  .strict();
export type ProfileInput = z.infer<typeof profileInputSchema>;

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
  createdAt: string;
  updatedAt: string;
}

interface Row {
  id: string;
  name: string;
  kind: "existing" | "phone";
  protocol: "http" | "socks5";
  host: string;
  port: number;
  auth_enabled: number;
  username: string | null;
  secret_reference: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export class ProfileError extends Error {
  constructor(
    public readonly code: "NOT_FOUND" | "DUPLICATE_NAME",
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

export class ProfileStore {
  constructor(
    private readonly db: Db,
    private readonly secrets: SecretStore,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  private async view(r: Row): Promise<Profile> {
    const hasPassword = r.secret_reference ? (await this.secrets.get(r.secret_reference).catch(() => null)) !== null : false;
    return {
      id: r.id, name: r.name, kind: r.kind, protocol: r.protocol, host: r.host, port: r.port,
      authEnabled: r.auth_enabled === 1, username: r.username, hasPassword, notes: r.notes, createdAt: r.created_at, updatedAt: r.updated_at,
    };
  }

  private row(id: string): Row {
    const r = this.db.prepare("SELECT * FROM proxy_profiles WHERE id = ?").get(id) as Row | undefined;
    if (!r) throw new ProfileError("NOT_FOUND", "That profile does not exist.", 404);
    return r;
  }

  secretNameOf(id: string): string | null {
    return this.row(id).secret_reference;
  }

  async list(): Promise<Profile[]> {
    const rows = this.db.prepare("SELECT * FROM proxy_profiles ORDER BY name COLLATE NOCASE").all() as unknown as Row[];
    return Promise.all(rows.map((r) => this.view(r)));
  }

  async get(id: string): Promise<Profile> {
    return this.view(this.row(id));
  }

  /** The password for a profile, for internal use only. Never returned by the API. */
  async password(id: string): Promise<string | undefined> {
    const ref = this.row(id).secret_reference;
    return ref ? ((await this.secrets.get(ref)) ?? undefined) : undefined;
  }

  async create(input: ProfileInput): Promise<Profile> {
    const id = randomUUID();
    const t = this.now();
    const auth = input.username !== undefined;
    const ref = auth ? `profile:${id}` : null;
    try {
      this.db
        .prepare("INSERT INTO proxy_profiles (id,name,kind,protocol,host,port,auth_enabled,username,secret_reference,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(id, input.name, input.kind, input.protocol, input.host, input.port, auth ? 1 : 0, input.username ?? null, ref, input.notes ?? null, t, t);
    } catch (err) {
      if (String((err as Error).message).includes("UNIQUE")) throw new ProfileError("DUPLICATE_NAME", "A profile with that name already exists.", 409);
      throw err;
    }
    if (ref && input.password) await this.secrets.set(ref, input.password);
    return this.get(id);
  }

  async update(id: string, input: ProfileInput): Promise<Profile> {
    const existing = this.row(id);
    const auth = input.username !== undefined;
    const ref = auth ? (existing.secret_reference ?? `profile:${id}`) : null;
    try {
      this.db
        .prepare("UPDATE proxy_profiles SET name=?,kind=?,protocol=?,host=?,port=?,auth_enabled=?,username=?,secret_reference=?,notes=?,updated_at=? WHERE id=?")
        .run(input.name, input.kind, input.protocol, input.host, input.port, auth ? 1 : 0, input.username ?? null, ref, input.notes ?? null, this.now(), id);
    } catch (err) {
      if (String((err as Error).message).includes("UNIQUE")) throw new ProfileError("DUPLICATE_NAME", "A profile with that name already exists.", 409);
      throw err;
    }
    if (!auth && existing.secret_reference) await this.secrets.delete(existing.secret_reference);
    else if (ref && input.password) await this.secrets.set(ref, input.password);
    else if (ref && input.clearPassword) await this.secrets.delete(ref);
    return this.get(id);
  }

  async delete(id: string): Promise<void> {
    const r = this.row(id);
    this.db.prepare("DELETE FROM proxy_profiles WHERE id = ?").run(id);
    if (r.secret_reference) await this.secrets.delete(r.secret_reference);
  }
}
