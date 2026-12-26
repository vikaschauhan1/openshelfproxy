export interface ClientInfo {
  id: string;
  address: string;
  authenticated: boolean;
  approved: boolean;
  connections: number;
  bytesFromClient: number;
  bytesToClient: number;
  firstSeen: string;
  lastSeen: string;
  revoked: boolean;
}

interface Entry extends ClientInfo {
  sockets: Set<{ destroy(): void }>;
}

/** Tracks which devices are using a shared proxy, and lets one be revoked for the rest of the session. */
export class ClientRegistry {
  private readonly clients = new Map<string, Entry>();
  private readonly revokedAddresses = new Set<string>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  idFor(address: string): string {
    return address.replace(/[^0-9a-fA-F.:]/g, "").replace(/[.:]/g, "-");
  }

  isRevoked(address: string): boolean {
    return this.revokedAddresses.has(address);
  }

  open(address: string, socket: { destroy(): void }, flags: { authenticated: boolean; approved: boolean }): void {
    const id = this.idFor(address);
    const t = this.now().toISOString();
    const e =
      this.clients.get(id) ??
      ({ id, address, authenticated: false, approved: false, connections: 0, bytesFromClient: 0, bytesToClient: 0, firstSeen: t, lastSeen: t, revoked: false, sockets: new Set() } as Entry);
    e.authenticated ||= flags.authenticated;
    e.approved ||= flags.approved;
    e.lastSeen = t;
    e.sockets.add(socket);
    e.connections = e.sockets.size;
    this.clients.set(id, e);
  }

  mark(address: string, flags: { authenticated: boolean; approved: boolean }): void {
    const e = this.clients.get(this.idFor(address));
    if (!e) return;
    e.authenticated ||= flags.authenticated;
    e.approved ||= flags.approved;
  }

  close(address: string, socket: { destroy(): void }, bytesFromClient: number, bytesToClient: number): void {
    const e = this.clients.get(this.idFor(address));
    if (!e) return;
    e.sockets.delete(socket);
    e.connections = e.sockets.size;
    e.bytesFromClient += bytesFromClient;
    e.bytesToClient += bytesToClient;
    e.lastSeen = this.now().toISOString();
  }

  list(): ClientInfo[] {
    return [...this.clients.values()].map(({ sockets: _s, ...info }) => info);
  }

  revoke(id: string): boolean {
    const e = this.clients.get(id);
    if (!e) return false;
    e.revoked = true;
    this.revokedAddresses.add(e.address);
    for (const s of e.sockets) s.destroy();
    return true;
  }

  closeAll(): void {
    for (const e of this.clients.values()) for (const s of e.sockets) s.destroy();
  }
}
