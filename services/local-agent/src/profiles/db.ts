import { chmodSync, closeSync, mkdirSync, openSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";

// Loaded through require so bundlers and test runners do not rewrite the experimental `node:sqlite` specifier.
const { DatabaseSync: Database } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");

export type Db = DatabaseSync;

const MIGRATIONS: string[] = [
  `CREATE TABLE proxy_profiles (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL UNIQUE,
     kind TEXT NOT NULL CHECK (kind IN ('existing','phone')),
     protocol TEXT NOT NULL CHECK (protocol IN ('http','socks5')),
     host TEXT NOT NULL,
     port INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
     auth_enabled INTEGER NOT NULL DEFAULT 0,
     username TEXT,
     secret_reference TEXT,
     notes TEXT,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE TABLE connection_sessions (
     id TEXT PRIMARY KEY,
     mode TEXT NOT NULL,
     state TEXT NOT NULL,
     platform TEXT NOT NULL,
     selected_interface TEXT,
     local_address TEXT,
     proxy_endpoint TEXT,
     started_at TEXT NOT NULL,
     ended_at TEXT,
     error_code TEXT
   );
   CREATE TABLE connection_statistics (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     session_id TEXT NOT NULL REFERENCES connection_sessions(id) ON DELETE CASCADE,
     bytes_sent INTEGER NOT NULL,
     bytes_received INTEGER NOT NULL,
     active_connections INTEGER NOT NULL,
     recorded_at TEXT NOT NULL
   );`,
];

/** Opens (and creates) the database with owner-only permissions and applies pending migrations. */
export function openDatabase(file: string): Db {
  if (file !== ":memory:") {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    // Create the file owner-only first; SQLite gives its -wal/-shm companions the same mode.
    closeSync(openSync(file, "a", 0o600));
    chmodSync(file, 0o600);
  }
  const db = new Database(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  for (let v = row.user_version; v < MIGRATIONS.length; v++) {
    db.exec("BEGIN");
    try {
      db.exec(MIGRATIONS[v]!);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
  return db;
}
