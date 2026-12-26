import { EventEmitter } from "node:events";
import { listInterfaces, type NetInterface } from "./interfaces.js";

export function fingerprint(list: NetInterface[]): string {
  return list
    .map((i) => `${i.name}|${i.address}|${i.prefix}|${i.isDefaultRoute ? 1 : 0}`)
    .sort()
    .join(";");
}

/** Polls for interface changes (address, route, up/down) and emits `change` once per real change. */
export class NetworkMonitor extends EventEmitter {
  private timer: NodeJS.Timeout | null = null;
  private last = "";

  constructor(
    private readonly read: () => NetInterface[] = () => listInterfaces(),
    private readonly intervalMs = 3000,
  ) {
    super();
  }

  start(): void {
    if (this.timer) return;
    this.last = fingerprint(this.read());
    this.timer = setInterval(() => this.check(), this.intervalMs);
    this.timer.unref();
  }

  /** Exposed so tests and the dashboard's Refresh button can force a check. */
  check(): boolean {
    const list = this.read();
    const now = fingerprint(list);
    if (now === this.last) return false;
    this.last = now;
    this.emit("change", list);
    return true;
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
