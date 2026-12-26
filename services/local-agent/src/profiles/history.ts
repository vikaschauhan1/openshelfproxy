import type { SessionState, StatusView } from "../sessions/manager.js";
import type { Db } from "./db.js";

export interface HistoryRow {
  id: string;
  mode: string;
  state: string;
  platform: string;
  selectedInterface: string | null;
  proxyEndpoint: string | null;
  startedAt: string;
  endedAt: string | null;
  errorCode: string | null;
  bytesSent: number | null;
  bytesReceived: number | null;
}

/** Records connection sessions and their final traffic counters. Contains no secrets, URLs or destinations. */
export class HistoryStore {
  private currentId: string | null = null;
  private last: StatusView | null = null;

  constructor(
    private readonly db: Db,
    private readonly platform: string = process.platform,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  /** Feed every status change from the session manager. */
  onStatus(s: StatusView): void {
    if (s.state === "CONNECTED" && s.sessionId && s.sessionId !== this.currentId) {
      this.currentId = s.sessionId;
      this.db
        .prepare("INSERT OR IGNORE INTO connection_sessions (id,mode,state,platform,selected_interface,local_address,proxy_endpoint,started_at) VALUES (?,?,?,?,?,?,?,?)")
        .run(s.sessionId, "local-proxy", "CONNECTED", this.platform, null, s.proxy?.host ?? null, s.proxy ? `${s.proxy.host}:${s.proxy.port}` : null, s.startedAt ?? this.now());
    }
    if (s.state === "CONNECTED") this.last = s;
    if (this.currentId && (s.state === "DISCONNECTED" || s.state === "ERROR" || s.state === "RECOVERY_REQUIRED")) this.finish(s);
  }

  private finish(s: StatusView): void {
    const id = this.currentId!;
    this.currentId = null;
    this.db.prepare("UPDATE connection_sessions SET state=?, ended_at=?, error_code=? WHERE id=?").run(s.state, this.now(), s.error?.code ?? null, id);
    const stats = this.last?.stats;
    if (stats) {
      this.db
        .prepare("INSERT INTO connection_statistics (session_id,bytes_sent,bytes_received,active_connections,recorded_at) VALUES (?,?,?,?,?)")
        .run(id, stats.bytesFromClient, stats.bytesToClient, stats.activeConnections, this.now());
    }
    this.last = null;
  }

  recent(limit = 50): HistoryRow[] {
    const rows = this.db
      .prepare(
        `SELECT s.*, (SELECT bytes_sent FROM connection_statistics WHERE session_id=s.id ORDER BY id DESC LIMIT 1) AS bs,
                     (SELECT bytes_received FROM connection_statistics WHERE session_id=s.id ORDER BY id DESC LIMIT 1) AS br
         FROM connection_sessions s ORDER BY started_at DESC LIMIT ?`,
      )
      .all(Math.min(Math.max(limit, 1), 500)) as unknown as Record<string, string | number | null>[];
    return rows.map((r) => ({
      id: r.id as string, mode: r.mode as string, state: r.state as string, platform: r.platform as string,
      selectedInterface: r.selected_interface as string | null, proxyEndpoint: r.proxy_endpoint as string | null,
      startedAt: r.started_at as string, endedAt: r.ended_at as string | null, errorCode: r.error_code as string | null,
      bytesSent: r.bs as number | null, bytesReceived: r.br as number | null,
    }));
  }
}

export type { SessionState };
