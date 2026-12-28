import http from "node:http";
import net from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DirectDialer } from "../src/proxy/dialer.js";
import { SharingManager } from "../src/sharing/manager.js";
import type { NetInterface } from "../src/network/interfaces.js";
import { retryWithBackoff, backoffDelay } from "../src/util/backoff.js";
import { classifyInterface, chooseInterface, ipInSubnet, isPrivateIPv4, listInterfaces, parseProcNetRoute } from "../src/network/interfaces.js";
import { loopbackResolver, permissivePolicy, startEcho, startTarget, type TestTarget } from "./servers.js";

// These tests stand in for LAN devices with loopback aliases (127.0.0.2, 127.0.0.3, ...). Linux and Windows have the whole
// 127.0.0.0/8 range; macOS needs `sudo ifconfig lo0 alias 127.0.0.2` first (CI does this), so skip when it is missing.
const canAlias = await new Promise<boolean>((resolve) => {
  const s = net.createServer();
  s.once("error", () => resolve(false));
  s.listen(0, "127.0.0.2", () => s.close(() => resolve(true)));
});

const iface = (over: Partial<NetInterface> = {}): NetInterface => ({
  name: "eth0", type: "ethernet", address: "127.0.0.2", netmask: "255.0.0.0", prefix: 8, cidr: "127.0.0.2/8", mac: "00:00:00:00:00:00",
  isPrivate: true, isDefaultRoute: true, priority: 0, ...over,
});
const loopbackPrivate = (ip: string) => ip.startsWith("127.");

function get(host: string, port: number, url: string, opts: { from?: string; auth?: string } = {}): Promise<{ status: number; text: string; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const headers: Record<string, string> = { host: u.host };
    if (opts.auth) headers["proxy-authorization"] = opts.auth;
    const req = http.request({ host, port, method: "GET", path: url, headers, localAddress: opts.from, agent: false }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, text, headers: res.headers }));
    });
    req.on("error", reject);
    req.setTimeout(4000, () => req.destroy(new Error("timeout")));
    req.end();
  });
}

const basic = (u: string, p: string) => "Basic " + Buffer.from(`${u}:${p}`).toString("base64");

function tunnel(host: string, port: number, target: number, opts: { from?: string; auth?: string } = {}): Promise<{ socket: net.Socket; status: number }> {
  return new Promise((resolve, reject) => {
    const s = net.connect({ host, port, localAddress: opts.from }, () =>
      s.write(`CONNECT site.test:${target} HTTP/1.1\r\nHost: site.test:${target}\r\n${opts.auth ? `Proxy-Authorization: ${opts.auth}\r\n` : ""}\r\n`),
    );
    let buf = "";
    const onData = (d: Buffer) => {
      buf += d.toString("latin1");
      const end = buf.indexOf("\r\n\r\n");
      if (end < 0) return;
      s.off("data", onData);
      resolve({ socket: s, status: Number(/^HTTP\/1\.[01] (\d{3})/.exec(buf)?.[1]) });
    };
    s.on("data", onData);
    s.on("error", reject);
    s.setTimeout(4000, () => s.destroy(new Error("timeout")));
  });
}

/** Minimal SOCKS5 client. Resolves with the final reply code, or "closed"/auth failure markers. */
function socks5(host: string, port: number, target: { host: string; port: number }, opts: { from?: string; user?: string; pass?: string; methods?: number[] } = {}) {
  return new Promise<{ greeting: number | "closed"; auth?: number; reply?: number; socket: net.Socket }>((resolve) => {
    const s = net.connect({ host, port, localAddress: opts.from });
    s.on("error", () => resolve({ greeting: "closed", socket: s }));
    s.setTimeout(4000, () => s.destroy());
    let stage = 0;
    let buf = Buffer.alloc(0);
    const result: { greeting: number | "closed"; auth?: number; reply?: number; socket: net.Socket } = { greeting: "closed", socket: s };
    const sendRequest = () => {
      const name = Buffer.from(target.host);
      const p = Buffer.alloc(2);
      p.writeUInt16BE(target.port);
      s.write(Buffer.concat([Buffer.from([5, 1, 0, 3, name.length]), name, p]));
      stage = 2;
    };
    s.on("close", () => resolve(result));
    s.on("connect", () => s.write(Buffer.from([5, ...(opts.methods ? [opts.methods.length, ...opts.methods] : opts.user ? [2, 0, 2] : [1, 0])])));
    s.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      if (stage === 0 && buf.length >= 2) {
        result.greeting = buf[1]!;
        buf = buf.subarray(2);
        if (result.greeting === 0xff) return void s.end();
        if (result.greeting === 2) {
          const u = Buffer.from(opts.user ?? "");
          const pw = Buffer.from(opts.pass ?? "");
          s.write(Buffer.concat([Buffer.from([1, u.length]), u, Buffer.from([pw.length]), pw]));
          stage = 1;
        } else sendRequest();
      }
      if (stage === 1 && buf.length >= 2) {
        result.auth = buf[1]!;
        buf = buf.subarray(2);
        if (result.auth !== 0) return void s.end();
        sendRequest();
      }
      if (stage === 2 && buf.length >= 10) {
        result.reply = buf[1]!;
        buf = buf.subarray(10);
        stage = 3;
        resolve(result);
      }
    });
  });
}

let target: TestTarget;
let echo: Awaited<ReturnType<typeof startEcho>>;
let mgr: SharingManager;
const permissive = () => new DirectDialer(loopbackResolver, { policy: permissivePolicy });

function manager(opts: { list?: () => NetInterface[]; isPrivate?: (ip: string) => boolean; strict?: boolean } = {}) {
  mgr = new SharingManager({
    dialer: async () => (opts.strict ? new DirectDialer(loopbackResolver) : permissive()),
    discover: opts.list ?? (() => [iface()]),
    isPrivate: opts.isPrivate ?? loopbackPrivate,
    preferredPorts: { http: 0, socks5: 0 },
  });
  return mgr;
}

beforeEach(async () => {
  target = await startTarget();
  echo = await startEcho();
});
afterEach(async () => {
  await mgr?.stop();
  await target.close();
  await echo.close();
});

describe.skipIf(!canAlias)("HTTP sharing: authentication and access", () => {
  it("requires the generated credentials (407 otherwise), then forwards", async () => {
    const m = manager();
    await m.start({ protocol: "http" });
    const { host, port } = m.status().endpoint!;
    expect(host).toBe("127.0.0.2");
    const creds = m.getCredentials()!;
    const url = `http://site.test:${target.port}/x`;
    const none = await get(host, port, url, { from: "127.0.0.3" });
    expect(none.status).toBe(407);
    expect(none.headers["proxy-authenticate"]).toMatch(/^Basic/);
    expect((await get(host, port, url, { from: "127.0.0.3", auth: basic(creds.username, "wrong") })).status).toBe(407);
    const ok = await get(host, port, url, { from: "127.0.0.3", auth: basic(creds.username, creds.password) });
    expect(ok.status).toBe(200);
    expect(JSON.parse(ok.text).url).toBe("/x");
    expect(JSON.parse(ok.text).proxyAuth).toBeNull();
    expect(target.hits).toEqual(["GET /x"]);
  });

  it("authenticates CONNECT tunnels", async () => {
    const m = manager();
    await m.start({ protocol: "http" });
    const { host, port } = m.status().endpoint!;
    const c = m.getCredentials()!;
    expect((await tunnel(host, port, echo.port, { from: "127.0.0.3" })).status).toBe(407);
    const ok = await tunnel(host, port, echo.port, { from: "127.0.0.3", auth: basic(c.username, c.password) });
    expect(ok.status).toBe(200);
    ok.socket.write("hi");
    expect(await new Promise((r) => ok.socket.once("data", (d) => r(d.toString())))).toBe("echo:hi");
    ok.socket.destroy();
  });

  it("lets one approved device in without a password, but not its neighbours", async () => {
    const m = manager();
    await m.start({ protocol: "http", approvedDevice: "127.0.0.3" });
    const { host, port } = m.status().endpoint!;
    const url = `http://site.test:${target.port}/`;
    expect((await get(host, port, url, { from: "127.0.0.3" })).status).toBe(200);
    expect((await get(host, port, url, { from: "127.0.0.4" })).status).toBe(407);
    const clients = m.status().clients;
    expect(clients.find((c) => c.address === "127.0.0.3")?.approved).toBe(true);
    expect(m.status().warnings.join(" ")).toMatch(/spoofed/);
  });

  it("drops clients outside the interface's subnet", async () => {
    const m = manager({ list: () => [iface({ address: "127.0.0.2", netmask: "255.255.255.0", prefix: 24, cidr: "127.0.0.2/24" })] });
    await m.start({ protocol: "http" });
    const { host, port } = m.status().endpoint!;
    const c = m.getCredentials()!;
    await expect(get(host, port, `http://site.test:${target.port}/`, { from: "127.0.1.5", auth: basic(c.username, c.password) })).rejects.toThrow();
    expect(m.status().stats?.rejectedClients).toBeGreaterThanOrEqual(1);
  });

  it("locks out a client after repeated wrong passwords", async () => {
    const m = manager();
    await m.start({ protocol: "http" });
    const { host, port } = m.status().endpoint!;
    const c = m.getCredentials()!;
    const url = `http://site.test:${target.port}/`;
    for (let i = 0; i < 10; i++) await get(host, port, url, { from: "127.0.0.9", auth: basic(c.username, `bad${i}`) });
    await expect(get(host, port, url, { from: "127.0.0.9", auth: basic(c.username, c.password) })).rejects.toThrow();
    expect((await get(host, port, url, { from: "127.0.0.10", auth: basic(c.username, c.password) })).status).toBe(200);
  });

  it("still refuses private and local destinations (no open relay into the LAN)", async () => {
    const m = manager({ strict: true });
    await m.start({ protocol: "http" });
    const { host, port } = m.status().endpoint!;
    const c = m.getCredentials()!;
    const auth = basic(c.username, c.password);
    for (const u of ["http://192.168.0.1/", "http://127.0.0.1/", "http://169.254.169.254/"]) {
      expect((await get(host, port, u, { from: "127.0.0.3", auth })).status, u).toBe(403);
    }
  });

  it("revoking a client closes its connections and blocks it for the session", async () => {
    const m = manager();
    await m.start({ protocol: "http" });
    const { host, port } = m.status().endpoint!;
    const c = m.getCredentials()!;
    const auth = basic(c.username, c.password);
    const t = await tunnel(host, port, echo.port, { from: "127.0.0.6", auth });
    expect(t.status).toBe(200);
    const info = m.status().clients.find((x) => x.address === "127.0.0.6")!;
    expect(info.authenticated).toBe(true);
    expect(info.connections).toBe(1);
    const closed = new Promise((r) => t.socket.once("close", r));
    expect(m.revokeClient(info.id)).toBe(true);
    await closed;
    await expect(get(host, port, `http://site.test:${target.port}/`, { from: "127.0.0.6", auth })).rejects.toThrow();
    expect(m.status().clients.find((x) => x.address === "127.0.0.6")?.revoked).toBe(true);
    expect(m.revokeClient("nope")).toBe(false);
  });

  it("tracks per-client traffic", async () => {
    const m = manager();
    await m.start({ protocol: "http" });
    const { host, port } = m.status().endpoint!;
    const c = m.getCredentials()!;
    const t = await tunnel(host, port, echo.port, { from: "127.0.0.7", auth: basic(c.username, c.password) });
    t.socket.write("0123456789");
    await new Promise((r) => t.socket.once("data", r));
    t.socket.destroy();
    await new Promise((r) => setTimeout(r, 80));
    const info = m.status().clients.find((x) => x.address === "127.0.0.7")!;
    expect(info.bytesFromClient).toBeGreaterThan(10);
    expect(info.bytesToClient).toBeGreaterThan(10);
    expect(info.connections).toBe(0);
  });
});

describe.skipIf(!canAlias)("start validation", () => {
  it("refuses to share on a public address", async () => {
    const m = manager({ list: () => [iface({ isPrivate: false, address: "8.8.8.8" })] });
    await expect(m.start({ protocol: "http" })).rejects.toMatchObject({ code: "PUBLIC_INTERFACE" });
    expect(m.status().state).toBe("ERROR");
  });

  it("refuses virtual interfaces and reports no interface", async () => {
    await expect(manager({ list: () => [iface({ type: "virtual" })], isPrivate: loopbackPrivate }).start({ protocol: "http", interfaceName: "eth0" })).rejects.toMatchObject({ code: "VIRTUAL_INTERFACE" });
    await expect(manager({ list: () => [] }).start({ protocol: "http" })).rejects.toMatchObject({ code: "NO_INTERFACE" });
  });

  it.each(["8.8.8.8", "not-an-ip", "127.0.0.2", "127.0.0.255", "10.1.2.3"])("rejects approving %s", async (ip) => {
    const m = manager();
    await expect(m.start({ protocol: "http", approvedDevice: ip })).rejects.toMatchObject({ code: "BAD_DEVICE" });
  });

  it("with the default (strict) private check, loopback addresses cannot be approved", async () => {
    const m = new SharingManager({ dialer: async () => permissive(), discover: () => [iface()], preferredPorts: { http: 0, socks5: 0 } });
    mgr = m;
    await expect(m.start({ protocol: "http", approvedDevice: "127.0.0.3" })).rejects.toMatchObject({ code: "BAD_DEVICE" });
  });

  it("cannot start twice", async () => {
    const m = manager();
    await m.start({ protocol: "http" });
    await expect(m.start({ protocol: "http" })).rejects.toMatchObject({ code: "INVALID_STATE" });
  });

  it("keeps credentials out of status and clears them on stop", async () => {
    const m = manager();
    await m.start({ protocol: "http" });
    const c = m.getCredentials()!;
    expect(JSON.stringify(m.status())).not.toContain(c.password);
    expect(c.password.length).toBeGreaterThanOrEqual(20);
    await m.stop();
    expect(m.getCredentials()).toBeNull();
    expect(m.status().state).toBe("STOPPED");
  });
});

describe.skipIf(!canAlias)("SOCKS5 sharing", () => {
  it("authenticates with username and password and tunnels", async () => {
    const m = manager();
    await m.start({ protocol: "socks5" });
    const { host, port } = m.status().endpoint!;
    const c = m.getCredentials()!;
    const ok = await socks5(host, port, { host: "site.test", port: echo.port }, { from: "127.0.0.3", user: c.username, pass: c.password });
    expect(ok.auth).toBe(0);
    expect(ok.reply).toBe(0);
    ok.socket.write("yo");
    expect(await new Promise((r) => ok.socket.once("data", (d) => r(d.toString())))).toBe("echo:yo");
    ok.socket.destroy();
    const bad = await socks5(host, port, { host: "site.test", port: echo.port }, { from: "127.0.0.3", user: c.username, pass: "nope" });
    expect(bad.auth).toBe(1);
    expect(bad.reply).toBeUndefined();
  });

  it("rejects no-auth clients unless they are the approved device", async () => {
    const m = manager();
    await m.start({ protocol: "socks5", approvedDevice: "127.0.0.3" });
    const { host, port } = m.status().endpoint!;
    const stranger = await socks5(host, port, { host: "site.test", port: echo.port }, { from: "127.0.0.4" });
    expect(stranger.greeting).toBe(0xff);
    const approved = await socks5(host, port, { host: "site.test", port: echo.port }, { from: "127.0.0.3" });
    expect(approved.reply).toBe(0);
    approved.socket.destroy();
  });

  it("refuses private destinations with 'not allowed' (0x02)", async () => {
    const m = manager({ strict: true });
    await m.start({ protocol: "socks5" });
    const { host, port } = m.status().endpoint!;
    const c = m.getCredentials()!;
    for (const t of ["192.168.0.1", "169.254.169.254", "localhost"]) {
      const r = await socks5(host, port, { host: t, port: 80 }, { from: "127.0.0.3", user: c.username, pass: c.password });
      expect(r.reply, t).toBe(2);
    }
  });
});

describe.skipIf(!canAlias)("setup page and QR", () => {
  it("serves a setup page with endpoint details but never the password, and a QR for it", async () => {
    const m = manager();
    await m.start({ protocol: "http" });
    const st = m.status();
    const c = m.getCredentials()!;
    const u = new URL(st.setupUrl!);
    expect(u.hostname).toBe("127.0.0.2");
    const res = await new Promise<{ status: number; text: string }>((resolve, reject) => {
      http.get({ host: u.hostname, port: Number(u.port), path: "/setup", localAddress: "127.0.0.3", agent: false }, (r) => {
        let text = "";
        r.on("data", (d) => (text += d));
        r.on("end", () => resolve({ status: r.statusCode ?? 0, text }));
      }).on("error", reject);
    });
    expect(res.status).toBe(200);
    expect(res.text).toContain(String(st.endpoint!.port));
    expect(res.text).toContain("127.0.0.3");
    expect(res.text).not.toContain(c.password);
    expect(st.setupUrl).not.toContain(c.password);
    expect((await m.qrSvg()).startsWith("<svg")).toBe(true);
  });

  it("reports reachability honestly", async () => {
    const m = manager();
    await m.start({ protocol: "http" });
    expect(m.status().reachability).toMatchObject({ checked: true, reachableOnThisComputer: true });
    expect(m.status().reachability!.note).toMatch(/firewall/i);
  });
});

describe.skipIf(!canAlias)("network changes while sharing (phase 5)", () => {
  it("rebinds to the new address, keeps credentials, and recovers after the network returns", async () => {
    let list = [iface()];
    const m = manager({ list: () => list });
    await m.start({ protocol: "http" });
    const creds = m.getCredentials()!;
    const old = m.status().endpoint!;

    list = [iface({ address: "127.0.0.5", cidr: "127.0.0.5/8" })];
    await m.handleNetworkChange();
    const moved = m.status();
    expect(moved.state).toBe("RUNNING");
    expect(moved.endpoint!.host).toBe("127.0.0.5");
    expect(m.getCredentials()).toEqual(creds);
    const r = await get("127.0.0.5", moved.endpoint!.port, `http://site.test:${target.port}/`, { from: "127.0.0.3", auth: basic(creds.username, creds.password) });
    expect(r.status).toBe(200);
    await expect(get(old.host, old.port, `http://site.test:${target.port}/`, { from: "127.0.0.3" })).rejects.toThrow();

    list = [];
    await m.handleNetworkChange();
    expect(m.status().state).toBe("ERROR");
    expect(m.status().error?.code).toBe("NETWORK_LOST");

    list = [iface({ address: "127.0.0.6", cidr: "127.0.0.6/8" })];
    await m.handleNetworkChange();
    expect(m.status().state).toBe("RUNNING");
    expect(m.status().endpoint!.host).toBe("127.0.0.6");
  });

  it("does nothing when the interface is unchanged", async () => {
    const m = manager();
    await m.start({ protocol: "http" });
    const before = m.status().endpoint;
    await m.handleNetworkChange();
    expect(m.status().endpoint).toEqual(before);
  });
});

describe("interface discovery", () => {
  it("classifies interfaces", () => {
    expect(classifyInterface("docker0", { wireless: false, usb: false })).toBe("virtual");
    expect(classifyInterface("wlp2s0", { wireless: true, usb: false })).toBe("wifi");
    expect(classifyInterface("enp3s0", { wireless: false, usb: false })).toBe("ethernet");
    expect(classifyInterface("enx001122", { wireless: false, usb: true })).toBe("usb");
    expect(classifyInterface("weird0", { wireless: false, usb: false })).toBe("other");
  });

  it("knows private ranges and subnets", () => {
    for (const ip of ["10.0.0.1", "172.16.5.5", "172.31.0.1", "192.168.1.1"]) expect(isPrivateIPv4(ip)).toBe(true);
    for (const ip of ["8.8.8.8", "172.32.0.1", "169.254.1.1", "100.64.0.1", "127.0.0.1", "999.1.1.1"]) expect(isPrivateIPv4(ip)).toBe(false);
    expect(ipInSubnet("192.168.1.50", "192.168.1.10", 24)).toBe(true);
    expect(ipInSubnet("192.168.2.50", "192.168.1.10", 24)).toBe(false);
  });

  it("parses the default route", () => {
    const t = "Iface\tDestination\tGateway\nwlp2s0\t00000000\t0100A8C0\nwlp2s0\t0000A8C0\t00000000\n";
    expect(parseProcNetRoute(t)).toBe("wlp2s0");
    expect(parseProcNetRoute("Iface\tDestination\n")).toBeNull();
  });

  it("lists, orders and chooses interfaces (default route first, virtual never chosen)", () => {
    const mk = (address: string, netmask = "255.255.255.0") => [{ address, netmask, family: "IPv4" as const, mac: "aa", internal: false, cidr: null }];
    const list = listInterfaces(undefined, {
      networkInterfaces: () => ({ lo: [{ ...mk("127.0.0.1")[0]!, internal: true }], docker0: mk("172.17.0.1"), enx1: mk("192.168.42.5"), wlp2s0: mk("192.168.1.20"), enp3s0: mk("10.0.0.4") }),
      sysInfo: (n) => ({ wireless: n === "wlp2s0", usb: n === "enx1" }),
      defaultRouteInterface: () => "wlp2s0",
    });
    expect(list.map((i) => i.name)).toEqual(["wlp2s0", "enp3s0", "enx1", "docker0"]);
    expect(list.find((i) => i.name === "docker0")!.type).toBe("virtual");
    expect(chooseInterface(list)!.name).toBe("wlp2s0");
    expect(list[0]!.cidr).toBe("192.168.1.20/24");
    expect(chooseInterface(list.filter((i) => i.type === "virtual"))).toBeNull();
  });
});

describe("backoff", () => {
  it("doubles the delay up to a cap", () => {
    expect([0, 1, 2, 3, 10].map((a) => backoffDelay(a, 1000, 30_000))).toEqual([1000, 2000, 4000, 8000, 30_000]);
  });

  it("retries until success with bounded attempts", async () => {
    const waits: number[] = [];
    let calls = 0;
    const ok = await retryWithBackoff(async () => ++calls === 3, { sleep: async (ms) => void waits.push(ms) });
    expect(ok).toBe(true);
    expect(waits).toEqual([1000, 2000]);
    calls = 0;
    expect(await retryWithBackoff(async () => (calls++, false), { maxAttempts: 3, sleep: async () => {} })).toBe(false);
    expect(calls).toBe(3);
  });
});
