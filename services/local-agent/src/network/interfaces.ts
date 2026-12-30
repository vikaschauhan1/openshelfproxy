import { readFileSync, realpathSync, existsSync } from "node:fs";
import os from "node:os";

export type InterfaceType = "ethernet" | "wifi" | "usb" | "virtual" | "other";

export interface NetInterface {
  name: string;
  type: InterfaceType;
  address: string;
  netmask: string;
  prefix: number;
  cidr: string;
  mac: string;
  /** RFC 1918 address: the only kind Smart Proxy will share on. */
  isPrivate: boolean;
  isDefaultRoute: boolean;
  /** Lower is preferred. Derived from the configured type order. */
  priority: number;
}

export interface SysInfo {
  wireless: boolean;
  usb: boolean;
}

export interface InterfaceDeps {
  networkInterfaces: () => NodeJS.Dict<os.NetworkInterfaceInfo[]>;
  sysInfo: (name: string) => SysInfo;
  defaultRouteInterface: () => string | null;
}

export const DEFAULT_TYPE_ORDER: InterfaceType[] = ["ethernet", "wifi", "usb", "other", "virtual"];

const VIRTUAL = /^(lo|docker|veth|br-|virbr|vmnet|vboxnet|tun|tap|wg|tailscale|zt|ifb|dummy|cni|flannel|kube)/i;

export function ipv4ToInt(ip: string): number {
  const p = ip.split(".").map(Number);
  return (((p[0] ?? 0) << 24) | ((p[1] ?? 0) << 16) | ((p[2] ?? 0) << 8) | (p[3] ?? 0)) >>> 0;
}

export function isValidIPv4(ip: string): boolean {
  return /^(\d{1,3})(\.\d{1,3}){3}$/.test(ip) && ip.split(".").every((o) => Number(o) <= 255);
}

export function ipInSubnet(ip: string, networkAddress: string, prefix: number): boolean {
  if (prefix <= 0) return true;
  const m = (~0 << (32 - prefix)) >>> 0;
  return ((ipv4ToInt(ip) & m) >>> 0) === ((ipv4ToInt(networkAddress) & m) >>> 0);
}

/** RFC 1918 only. Link-local, CGNAT and public addresses are not "trusted private networks". */
export function isPrivateIPv4(ip: string): boolean {
  return isValidIPv4(ip) && (ipInSubnet(ip, "10.0.0.0", 8) || ipInSubnet(ip, "172.16.0.0", 12) || ipInSubnet(ip, "192.168.0.0", 16));
}

export function prefixFromNetmask(mask: string): number {
  return ipv4ToInt(mask).toString(2).replace(/0/g, "").length;
}

export function classifyInterface(name: string, info: SysInfo): InterfaceType {
  if (VIRTUAL.test(name)) return "virtual";
  if (info.usb) return "usb";
  if (info.wireless || /^(wl|wlan|wifi)/i.test(name)) return "wifi";
  if (/^(en|eth)/i.test(name)) return "ethernet";
  return "other";
}

export function parseProcNetRoute(text: string): string | null {
  for (const line of text.split("\n").slice(1)) {
    const f = line.trim().split(/\s+/);
    if (f[1] === "00000000" && f[0]) return f[0];
  }
  return null;
}

const realDeps: InterfaceDeps = {
  networkInterfaces: () => {
    try {
      return os.networkInterfaces();
    } catch {
      return {};
    }
  },
  sysInfo: (name) => {
    if (process.platform !== "linux") return { wireless: false, usb: false };
    try {
      const wireless = existsSync(`/sys/class/net/${name}/wireless`) || existsSync(`/sys/class/net/${name}/phy80211`);
      const usb = realpathSync(`/sys/class/net/${name}`).includes("/usb");
      return { wireless, usb };
    } catch {
      return { wireless: false, usb: false };
    }
  },
  defaultRouteInterface: () => {
    if (process.platform !== "linux") return null;
    try {
      return parseProcNetRoute(readFileSync("/proc/net/route", "utf8"));
    } catch {
      return null;
    }
  },
};

/** IPv4 interfaces that are up and have an address. Loopback is never listed. */
export function listInterfaces(typeOrder: InterfaceType[] = DEFAULT_TYPE_ORDER, deps: InterfaceDeps = realDeps): NetInterface[] {
  const def = deps.defaultRouteInterface();
  const out: NetInterface[] = [];
  for (const [name, infos] of Object.entries(deps.networkInterfaces())) {
    for (const info of infos ?? []) {
      if (info.family !== "IPv4" || info.internal) continue;
      const type = classifyInterface(name, deps.sysInfo(name));
      const prefix = prefixFromNetmask(info.netmask);
      const idx = typeOrder.indexOf(type);
      out.push({
        name,
        type,
        address: info.address,
        netmask: info.netmask,
        prefix,
        cidr: `${info.address}/${prefix}`,
        mac: info.mac,
        isPrivate: isPrivateIPv4(info.address),
        isDefaultRoute: name === def,
        priority: idx === -1 ? typeOrder.length : idx,
      });
    }
  }
  return out.sort((a, b) => Number(b.isDefaultRoute) - Number(a.isDefaultRoute) || a.priority - b.priority || a.name.localeCompare(b.name));
}

/** Best interface to share on: private address, default route first, then configured type order. Virtual ones are never chosen. */
export function chooseInterface(list: NetInterface[]): NetInterface | null {
  return list.find((i) => i.isPrivate && i.type !== "virtual") ?? null;
}
