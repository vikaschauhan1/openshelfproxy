export type RecordType = "A" | "AAAA";
const TYPE_CODE: Record<RecordType, number> = { A: 1, AAAA: 28 };

export interface DnsAnswer {
  rcode: number;
  addresses: string[];
  /** Smallest TTL among the address records, seconds. */
  ttl: number | null;
}

export function encodeQuery(name: string, type: RecordType): Buffer {
  const labels = name.replace(/\.$/, "").split(".");
  const parts: Buffer[] = [];
  // RFC 8484 section 4.1: use ID 0 so identical queries are cache friendly.
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0x0100, 2); // RD
  header.writeUInt16BE(1, 4);
  parts.push(header);
  for (const label of labels) {
    const bytes = Buffer.from(label, "ascii");
    if (bytes.length === 0 || bytes.length > 63) throw new Error("invalid DNS label");
    parts.push(Buffer.from([bytes.length]), bytes);
  }
  const tail = Buffer.alloc(5);
  tail.writeUInt16BE(TYPE_CODE[type], 1);
  tail.writeUInt16BE(1, 3);
  parts.push(tail);
  const out = Buffer.concat(parts);
  if (out.length > 512) throw new Error("DNS name too long");
  return out;
}

function skipName(buf: Buffer, offset: number): number {
  let pos = offset;
  for (let hops = 0; hops < 128; hops++) {
    const len = buf[pos];
    if (len === undefined) throw new Error("truncated DNS name");
    if (len === 0) return pos + 1;
    if ((len & 0xc0) === 0xc0) return pos + 2; // compression pointer ends the name
    pos += 1 + len;
  }
  throw new Error("DNS name too long");
}

function formatV6(b: Buffer): string {
  const groups: string[] = [];
  for (let i = 0; i < 16; i += 2) groups.push(b.readUInt16BE(i).toString(16));
  return groups.join(":");
}

export function decodeResponse(buf: Buffer): DnsAnswer {
  if (buf.length < 12) throw new Error("short DNS response");
  const flags = buf.readUInt16BE(2);
  if ((flags & 0x8000) === 0) throw new Error("not a DNS response");
  if ((flags & 0x0200) !== 0) throw new Error("truncated DNS response");
  const rcode = flags & 0x000f;
  const qd = buf.readUInt16BE(4);
  const an = buf.readUInt16BE(6);
  let pos = 12;
  for (let i = 0; i < qd; i++) pos = skipName(buf, pos) + 4;
  const addresses: string[] = [];
  let ttl: number | null = null;
  for (let i = 0; i < an; i++) {
    pos = skipName(buf, pos);
    if (pos + 10 > buf.length) throw new Error("truncated DNS record");
    const type = buf.readUInt16BE(pos);
    const recTtl = buf.readUInt32BE(pos + 4);
    const rdLen = buf.readUInt16BE(pos + 8);
    pos += 10;
    if (pos + rdLen > buf.length) throw new Error("truncated DNS record data");
    if (type === TYPE_CODE.A && rdLen === 4) {
      addresses.push(`${buf[pos]}.${buf[pos + 1]}.${buf[pos + 2]}.${buf[pos + 3]}`);
      ttl = ttl === null ? recTtl : Math.min(ttl, recTtl);
    } else if (type === TYPE_CODE.AAAA && rdLen === 16) {
      addresses.push(formatV6(buf.subarray(pos, pos + 16)));
      ttl = ttl === null ? recTtl : Math.min(ttl, recTtl);
    }
    pos += rdLen;
  }
  return { rcode, addresses, ttl };
}
