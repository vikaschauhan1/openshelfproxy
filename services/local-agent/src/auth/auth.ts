import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { writePrivateFile } from "../util/fs.js";

export const COOKIE_NAME = "sp_session";
const PAIRING_TTL_MS = 60_000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const token = (bytes = 32) => randomBytes(bytes).toString("base64url");

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Pairing codes (one-time, short-lived) and browser sessions. All in memory: a restart signs everyone out. */
export class AuthService {
  private readonly pairing = new Map<string, number>();
  private readonly sessions = new Map<string, number>();
  adminToken = token();

  constructor(private readonly now: () => number = Date.now) {}

  async writeAdminToken(file: string): Promise<void> {
    await writePrivateFile(file, this.adminToken);
  }

  static readAdminToken(file: string): Promise<string> {
    return readFile(file, "utf8");
  }

  isAdmin(presented: string | undefined): boolean {
    return !!presented && safeEqual(presented, this.adminToken);
  }

  createPairingCode(): string {
    this.prune();
    const code = token(24);
    this.pairing.set(code, this.now() + PAIRING_TTL_MS);
    return code;
  }

  /** Returns a new session id if the code is valid. The code is consumed either way it is found. */
  exchange(code: string): string | null {
    const expires = this.pairing.get(code);
    this.pairing.delete(code);
    if (expires === undefined || expires < this.now()) return null;
    const id = token();
    this.sessions.set(id, this.now() + SESSION_TTL_MS);
    return id;
  }

  isValidSession(id: string | undefined): boolean {
    if (!id) return false;
    const expires = this.sessions.get(id);
    if (expires === undefined) return false;
    if (expires < this.now()) {
      this.sessions.delete(id);
      return false;
    }
    return true;
  }

  revoke(id: string | undefined): void {
    if (id) this.sessions.delete(id);
  }

  private prune(): void {
    const t = this.now();
    for (const [k, v] of this.pairing) if (v < t) this.pairing.delete(k);
    for (const [k, v] of this.sessions) if (v < t) this.sessions.delete(k);
  }
}

/** Fixed-window limiter per key. */
export class RateLimiter {
  private readonly hits = new Map<string, { count: number; reset: number }>();
  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  allow(key: string): boolean {
    const t = this.now();
    const entry = this.hits.get(key);
    if (!entry || entry.reset < t) {
      this.hits.set(key, { count: 1, reset: t + this.windowMs });
      return true;
    }
    entry.count++;
    return entry.count <= this.max;
  }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}
