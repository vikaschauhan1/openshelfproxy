import { BlockList, isIP } from "node:net";

const blocked = new BlockList();
const v4: [string, number][] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // link-local, includes cloud metadata 169.254.169.254
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];
for (const [net, prefix] of v4) blocked.addSubnet(net, prefix, "ipv4");
const v6: [string, number][] = [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7], // unique local, includes fd00:ec2::254 metadata
  ["fe80::", 10],
  ["ff00::", 8],
];
for (const [net, prefix] of v6) blocked.addSubnet(net, prefix, "ipv6");

/** Extracts the embedded IPv4 from ::ffff:a.b.c.d and ::a.b.c.d style addresses. */
function embeddedV4(ip: string): string | null {
  const lower = ip.toLowerCase();
  const dotted = /^(?:::ffff:|::)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
  if (dotted?.[1]) return dotted[1];
  const hex = /^(?:::ffff:|::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (hex?.[1] && hex[2]) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return null;
}

/** True when the address must never be reached through the proxy. Unparseable input counts as blocked. */
export function isBlockedAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 0) return true;
  if (family === 6) {
    const inner = embeddedV4(ip);
    if (inner) return isBlockedAddress(inner);
    return blocked.check(ip, "ipv6");
  }
  return blocked.check(ip, "ipv4");
}

const LOCAL_SUFFIXES = [".localhost", ".local", ".localdomain", ".internal", ".lan", ".home.arpa", ".intranet", ".corp"];

/** Names that identify this machine or a private network and so are refused before any DNS lookup. */
export function isLocalHostname(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  if (h === "localhost" || h === "ip6-localhost" || h === "metadata.google.internal") return true;
  if (!h.includes(".")) return true;
  return LOCAL_SUFFIXES.some((s) => h.endsWith(s));
}

export type TargetVerdict = { ok: true } | { ok: false; reason: string };

/** Pre-resolution check applied to every destination, whatever the dialer. */
export function checkTargetName(host: string): TargetVerdict {
  const bare = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  if (isIP(bare)) {
    return isBlockedAddress(bare) ? { ok: false, reason: "destination is a local or private address" } : { ok: true };
  }
  if (isLocalHostname(bare)) return { ok: false, reason: "destination is a local or private name" };
  return { ok: true };
}
