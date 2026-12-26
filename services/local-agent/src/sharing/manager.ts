import { EventEmitter } from "node:events";
import http from "node:http";
import net from "node:net";
import QRCode from "qrcode";
import { chooseInterface, ipInSubnet, isPrivateIPv4, isValidIPv4, listInterfaces, type InterfaceType, type NetInterface } from "../network/interfaces.js";
import { ClientRegistry, type ClientInfo } from "../proxy/clients.js";
import type { Dialer } from "../proxy/dialer.js";
import { HttpProxyEngine, normalizeRemote, type ProxyEngine, type ProxyStats } from "../proxy/engine.js";
import { Socks5Engine } from "../proxy/socks5-server.js";
import { SessionError } from "../sessions/manager.js";
import { nullLogger, type Logger } from "../util/logger.js";
import { generateCredentials, SharingAccess, type Credentials } from "./access.js";
import { renderSetupPage } from "./setup-page.js";

export type SharingState = "STOPPED" | "STARTING" | "RUNNING" | "REBINDING" | "ERROR";

export interface SharingStartOptions {
  interfaceName?: string;
  protocol: "http" | "socks5";
  /** A single private IPv4 address that may connect without a password. */
  approvedDevice?: string;
  upstreamPassword?: string;
}

export interface SharingStatus {
  state: SharingState;
  protocol: "http" | "socks5" | null;
  interface: { name: string; type: string; address: string; cidr: string } | null;
  endpoint: { host: string; port: number } | null;
  setupUrl: string | null;
  approvedDevice: string | null;
  clients: ClientInfo[];
  stats: ProxyStats | null;
  error: { code: string; message: string } | null;
  reachability: { checked: boolean; reachableOnThisComputer: boolean; note: string } | null;
  warnings: string[];
}

export interface SharingDeps {
  dialer: (upstreamPassword?: string) => Promise<Dialer>;
  logger?: Logger;
  /** Preferred ports: tried first, any free port otherwise. */
  preferredPorts?: { http: number; socks5: number };
  typeOrder?: () => InterfaceType[];
  /** Test hook: replaces interface discovery. */
  discover?: () => NetInterface[];
  /** Test hook: defaults to RFC 1918. */
  isPrivate?: (ip: string) => boolean;
}

export class SharingManager extends EventEmitter {
  private state: SharingState = "STOPPED";
  private engine: ProxyEngine | null = null;
  private setupServer: http.Server | null = null;
  private registry = new ClientRegistry();
  private credentials: Credentials | null = null;
  private opts: SharingStartOptions | null = null;
  private iface: NetInterface | null = null;
  private endpoint: { host: string; port: number } | null = null;
  private setupPort = 0;
  private approvedDevice: string | null = null;
  private error: SharingStatus["error"] = null;
  private reach: SharingStatus["reachability"] = null;
  private busy = false;
  private readonly log: Logger;

  constructor(private readonly deps: SharingDeps) {
    super();
    this.log = deps.logger ?? nullLogger;
  }

  interfaces(): NetInterface[] {
    return (this.deps.discover ?? (() => listInterfaces(this.deps.typeOrder?.())))();
  }

  status(): SharingStatus {
    const proto = this.opts?.protocol ?? null;
    const warnings: string[] = [];
    if (this.state === "RUNNING") {
      warnings.push("Anyone on this network who has the password can use your internet connection. Share it only with devices you trust.");
      if (this.approvedDevice) warnings.push("An IP address can be spoofed or reassigned. Approve a device only on a network you trust, and stop sharing when finished.");
      if (proto === "socks5") warnings.push("Phone Wi-Fi proxy settings only offer HTTP. Use SOCKS5 only with an app that supports it.");
    }
    return {
      state: this.state,
      protocol: proto,
      interface: this.iface ? { name: this.iface.name, type: this.iface.type, address: this.iface.address, cidr: this.iface.cidr } : null,
      endpoint: this.endpoint,
      setupUrl: this.state === "RUNNING" && this.iface ? `http://${this.iface.address}:${this.setupPort}/setup` : null,
      approvedDevice: this.approvedDevice,
      clients: this.registry.list(),
      stats: this.engine?.stats() ?? null,
      error: this.error,
      reachability: this.reach,
      warnings,
    };
  }

  /** Credentials are returned only by this call, never in status. */
  getCredentials(): Credentials | null {
    return this.state === "RUNNING" || this.state === "REBINDING" ? this.credentials : null;
  }

  private set(state: SharingState): void {
    this.state = state;
    this.emit("status", this.status());
  }

  async start(opts: SharingStartOptions): Promise<void> {
    if (this.busy || (this.state !== "STOPPED" && this.state !== "ERROR")) {
      throw new SessionError("INVALID_STATE", "Sharing is already running. Stop it first.");
    }
    this.busy = true;
    try {
      this.error = null;
      this.set("STARTING");
      const list = this.interfaces();
      const iface = opts.interfaceName ? list.find((i) => i.name === opts.interfaceName) : chooseInterface(list);
      if (!iface && !opts.interfaceName && list.length > 0 && list.every((i) => !i.isPrivate)) {
        throw new SessionError("PUBLIC_INTERFACE", "This computer only has public network addresses. Smart Proxy shares only on private networks (like home or office Wi-Fi) so it cannot become an open proxy.", 400);
      }
      if (!iface) throw new SessionError("NO_INTERFACE", "No usable network connection was found. Connect to Wi-Fi or Ethernet and try again.", 400);
      if (!iface.isPrivate) {
        throw new SessionError("PUBLIC_INTERFACE", "That network has a public address. Smart Proxy only shares on private networks (like home or office Wi-Fi) so it cannot become an open proxy.", 400);
      }
      if (iface.type === "virtual") throw new SessionError("VIRTUAL_INTERFACE", "Choose a real network connection, not a virtual one.", 400);
      let approved: string | null = null;
      if (opts.approvedDevice) approved = this.validateApproved(opts.approvedDevice, iface);
      this.registry = new ClientRegistry();
      this.credentials = generateCredentials();
      this.opts = opts;
      this.approvedDevice = approved;
      await this.bind(iface, opts.upstreamPassword);
      this.set("RUNNING");
    } catch (err) {
      await this.teardown();
      const e = err instanceof SessionError ? err : new SessionError("SHARING_FAILED", (err as Error).message, 500);
      this.error = { code: e.code, message: e.message };
      this.set("ERROR");
      throw e;
    } finally {
      this.busy = false;
    }
  }

  private validateApproved(ip: string, iface: NetInterface): string {
    if (!isValidIPv4(ip) || !(this.deps.isPrivate ?? isPrivateIPv4)(ip)) throw new SessionError("BAD_DEVICE", "Approve a single private address such as 192.168.1.23. Public addresses are never approved.", 400);
    if (!ipInSubnet(ip, iface.address, iface.prefix)) throw new SessionError("BAD_DEVICE", "That address is not on the selected network.", 400);
    if (ip === iface.address) throw new SessionError("BAD_DEVICE", "That is this computer's own address.", 400);
    const last = ip.split(".")[3];
    if (last === "0" || last === "255") throw new SessionError("BAD_DEVICE", "That is a network or broadcast address, not a device.", 400);
    return ip;
  }

  private async bind(iface: NetInterface, upstreamPassword?: string): Promise<void> {
    const opts = this.opts!;
    const access = new SharingAccess({ subnet: { address: iface.address, prefix: iface.prefix }, credentials: this.credentials!, approvedIp: this.approvedDevice, registry: this.registry, isPrivate: this.deps.isPrivate });
    const dialer = await this.deps.dialer(upstreamPassword);
    const common = { dialer, logger: this.log, listenHost: iface.address, access, clients: this.registry };
    const ports = this.deps.preferredPorts ?? { http: 8888, socks5: 1080 };
    this.engine = opts.protocol === "http" ? new HttpProxyEngine({ ...common, preferredPort: ports.http }) : new Socks5Engine({ ...common, preferredPort: ports.socks5 });
    this.endpoint = await this.engine.start();
    this.iface = iface;

    this.setupServer = http.createServer((req, res) => {
      const remote = normalizeRemote(req.socket.remoteAddress);
      if (!access.allowConnection(remote)) {
        res.writeHead(403).end();
        return;
      }
      if (req.method !== "GET" || !req.url?.startsWith("/setup")) {
        res.writeHead(404).end();
        return;
      }
      const html = renderSetupPage({ host: iface.address, port: this.endpoint!.port, protocol: opts.protocol, clientIp: remote, approvedOnly: !!this.approvedDevice });
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(html);
    });
    this.setupServer.on("connection", (s) => s.on("error", () => {}));
    this.setupPort = await new Promise<number>((resolve, reject) => {
      this.setupServer!.once("error", reject);
      this.setupServer!.listen(0, iface.address, () => resolve((this.setupServer!.address() as net.AddressInfo).port));
    });
    this.reach = await this.checkReachable(iface.address, this.endpoint.port);
  }

  private checkReachable(host: string, port: number): Promise<NonNullable<SharingStatus["reachability"]>> {
    return new Promise((resolve) => {
      const s = net.connect({ host, port, timeout: 3000 });
      const done = (ok: boolean) => {
        s.destroy();
        resolve({
          checked: true,
          reachableOnThisComputer: ok,
          note: ok
            ? "The proxy answers on this computer's network address. Another device can still be blocked by a firewall or by Wi-Fi client isolation. If a device cannot connect, check those two."
            : "The proxy did not answer on this computer's network address. Check the firewall.",
        });
      };
      s.once("connect", () => done(true));
      s.once("error", () => done(false));
      s.once("timeout", () => done(false));
    });
  }

  async qrSvg(): Promise<string> {
    const url = this.status().setupUrl;
    if (!url) throw new SessionError("NOT_RUNNING", "Start sharing first.", 409);
    return QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
  }

  revokeClient(id: string): boolean {
    const ok = this.registry.revoke(id);
    if (ok) this.emit("status", this.status());
    return ok;
  }

  /** Approving an address while running; same checks as at start. */
  approveDevice(ip: string | null): void {
    if (this.state !== "RUNNING" || !this.iface) throw new SessionError("NOT_RUNNING", "Start sharing first.", 409);
    this.approvedDevice = ip === null ? null : this.validateApproved(ip, this.iface);
    // The access object is bound at start; rebind so the new rule takes effect.
    void this.rebind("approval changed");
  }

  /** Called when the set of network interfaces changes. Rebinds if the shared interface moved or went away. */
  async handleNetworkChange(): Promise<void> {
    if (this.state !== "RUNNING" && this.state !== "ERROR") return;
    if (!this.opts) return;
    const wanted = this.opts.interfaceName ?? this.iface?.name;
    const now = this.interfaces().find((i) => (wanted ? i.name === wanted : true) && i.isPrivate && i.type !== "virtual");
    if (this.state === "RUNNING") {
      if (now && this.iface && now.address === this.iface.address && now.prefix === this.iface.prefix) return;
      await this.rebind(now ? "address changed" : "network lost", now ?? null);
    } else if (now && this.error?.code === "NETWORK_LOST") {
      await this.rebind("network back", now);
    }
  }

  private async rebind(reason: string, target?: NetInterface | null): Promise<void> {
    if (this.busy || !this.opts) return;
    this.busy = true;
    try {
      this.log.info("sharing rebind", { reason });
      this.set("REBINDING");
      const oldIface = this.iface;
      await this.stopListeners();
      const iface = target === undefined ? oldIface : target;
      if (!iface) {
        this.error = { code: "NETWORK_LOST", message: "The network connection was lost. Sharing will resume if it comes back." };
        this.iface = null;
        this.endpoint = null;
        this.set("ERROR");
        return;
      }
      if (this.approvedDevice && !ipInSubnet(this.approvedDevice, iface.address, iface.prefix)) this.approvedDevice = null;
      await this.bind(iface);
      this.error = null;
      this.set("RUNNING");
    } catch (err) {
      this.error = { code: "NETWORK_LOST", message: `Could not resume sharing: ${(err as Error).message}` };
      this.set("ERROR");
    } finally {
      this.busy = false;
    }
  }

  private async stopListeners(): Promise<void> {
    this.registry.closeAll();
    const e = this.engine;
    this.engine = null;
    await e?.stop();
    const s = this.setupServer;
    this.setupServer = null;
    if (s) await new Promise<void>((r) => (s.closeAllConnections(), s.close(() => r())));
  }

  private async teardown(): Promise<void> {
    await this.stopListeners();
    this.iface = null;
    this.endpoint = null;
    this.credentials = null;
    this.approvedDevice = null;
    this.reach = null;
  }

  async stop(): Promise<void> {
    if (this.state === "STOPPED") return;
    await this.teardown();
    this.opts = null;
    this.error = null;
    this.set("STOPPED");
  }
}
