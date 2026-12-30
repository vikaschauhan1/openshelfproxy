import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { z } from "zod";
import { AuthService, COOKIE_NAME, RateLimiter, parseCookies } from "../auth/auth.js";
import type { DohResolver } from "../dns/doh-resolver.js";
import { chooseInterface, listInterfaces, type InterfaceType } from "../network/interfaces.js";
import type { NetworkMonitor } from "../network/monitor.js";
import type { HistoryStore } from "../profiles/history.js";
import { diagnoseUpstream } from "../profiles/diagnose.js";
import { ProfileError, profileInputSchema, type ProfileStore } from "../profiles/store.js";
import type { SharingManager } from "../sharing/manager.js";
import { SessionError, type SessionManager } from "../sessions/manager.js";
import { discoverNetworkProxy } from "../network/discovery.js";
import { hostSchema, upstreamInputSchema, type SecretStore, type SettingsStore } from "../settings/store.js";
import type { Logger } from "../util/logger.js";

export interface ServerDeps {
  manager: SessionManager;
  settings: SettingsStore;
  secrets: SecretStore;
  auth: AuthService;
  logger: Logger;
  version: string;
  /** The port the dashboard is served on; used for Host and Origin checks. */
  getPort: () => number;
  staticDir?: string;
  resolver?: DohResolver;
  sharing: SharingManager;
  profiles: ProfileStore;
  history: HistoryStore;
  network: NetworkMonitor;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".md": "text/markdown; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".map": "application/json",
};

const connectBody = z
  .object({
    approve: z.boolean().optional(),
    upstreamPassword: z.string().max(255).optional(),
    mode: z.enum(["local", "discover"]).optional(),
    pacUrl: z.string().url().max(1024).optional(),
  })
  .strict();
const recoverBody = z.object({ force: z.boolean().optional() }).strict();
const ORDERS: Record<string, InterfaceType[]> = {
  ethernet: ["ethernet", "wifi", "usb"],
  wifi: ["wifi", "ethernet", "usb"],
  usb: ["usb", "ethernet", "wifi"],
};
const settingsBody = z
  .object({
    allowSystemDnsFallback: z.boolean().optional(),
    preferredPort: z.number().int().min(1).max(65535).optional(),
    autoReconnect: z.boolean().optional(),
    interfacePreference: z.enum(["ethernet", "wifi", "usb"]).optional(),
  })
  .strict();
const sharingStartBody = z
  .object({
    interfaceName: z.string().regex(/^[A-Za-z0-9_.:-]{1,32}$/).optional(),
    protocol: z.enum(["http", "socks5"]),
    approvedDevice: z.string().max(45).optional(),
    upstreamPassword: z.string().max(255).optional(),
  })
  .strict();
const approveBody = z.object({ ip: z.string().max(45).nullable() }).strict();
const idParam = z.object({ id: z.string().uuid() });
const clientIdParam = z.object({ id: z.string().regex(/^[0-9a-fA-F-]{1,64}$/) });
const testBody = upstreamInputSchema.extend({ host: hostSchema, phone: z.boolean().optional() }).strict();
const profileTestBody = z.object({ password: z.string().max(255).optional() }).strict();
const upstreamBody = upstreamInputSchema.extend({ host: hostSchema }).strict();
const exchangeBody = z.object({ code: z.string().min(10).max(200) }).strict();

export async function buildServer(deps: ServerDeps): Promise<FastifyInstance> {
  const { manager, settings, secrets, auth, sharing, profiles, history, network } = deps;
  const app = Fastify({ logger: false, bodyLimit: 16 * 1024, trustProxy: false });
  await app.register(websocket, { options: { maxPayload: 4096 } });

  const allowedHosts = () => new Set([`127.0.0.1:${deps.getPort()}`, `localhost:${deps.getPort()}`]);
  const allowedOrigins = () => new Set([...allowedHosts()].map((h) => `http://${h}`));
  const limiter = new RateLimiter(10, 60_000);
  const heavyLimiter = new RateLimiter(20, 60_000);

  const sessionOf = (req: FastifyRequest) => parseCookies(req.headers.cookie)[COOKIE_NAME];
  const bearerOf = (req: FastifyRequest) => /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];

  const fail = (reply: FastifyReply, status: number, code: string, message: string) =>
    reply.code(status).send({ error: { code, message } });

  // Host check first: blocks DNS rebinding, where a hostile site resolves its own name to 127.0.0.1.
  app.addHook("onRequest", async (req, reply) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header(
      "Content-Security-Policy",
      "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    if (!allowedHosts().has(req.headers.host ?? "")) return fail(reply, 421, "BAD_HOST", "Unexpected Host header.");
    if (!req.url.startsWith("/api/")) return;
    reply.header("Cache-Control", "no-store");

    const url = req.url.split("?")[0]!;
    const origin = req.headers.origin;
    const mutating = req.method !== "GET" && req.method !== "HEAD";
    if (origin !== undefined && !allowedOrigins().has(origin)) return fail(reply, 403, "BAD_ORIGIN", "Unexpected Origin.");

    if (url === "/api/v1/health") return;
    if (url === "/api/v1/auth/pairing") {
      // Launcher only: needs the admin token from a 0600 file, and browsers must not be able to call it.
      if (origin !== undefined) return fail(reply, 403, "BAD_ORIGIN", "Not available from a web page.");
      if (!limiter.allow("pairing")) return fail(reply, 429, "RATE_LIMITED", "Too many attempts.");
      if (!auth.isAdmin(bearerOf(req))) return fail(reply, 401, "UNAUTHORIZED", "Admin token required.");
      return;
    }
    if (url === "/api/v1/auth/exchange") {
      if (!limiter.allow("exchange")) return fail(reply, 429, "RATE_LIMITED", "Too many attempts.");
      if (origin === undefined) return fail(reply, 403, "BAD_ORIGIN", "Origin required.");
      return;
    }
    if (!auth.isValidSession(sessionOf(req))) return fail(reply, 401, "UNAUTHORIZED", "Open Smart Proxy from the application menu to sign in.");
    if (mutating && origin === undefined) return fail(reply, 403, "BAD_ORIGIN", "Origin required.");
    if (mutating && !heavyLimiter.allow(url)) return fail(reply, 429, "RATE_LIMITED", "Too many requests.");
  });

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    if (err instanceof ProfileError) return fail(reply, err.status, err.code, err.message);
    if (err instanceof SessionError) return fail(reply, err.httpStatus, err.code, err.message);
    if (err instanceof z.ZodError) return fail(reply, 400, "INVALID_INPUT", err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
    if (err.statusCode && err.statusCode < 500) return fail(reply, err.statusCode, "BAD_REQUEST", "Invalid request.");
    deps.logger.error("request failed", { message: err.message });
    return fail(reply, 500, "INTERNAL", "Something went wrong inside Smart Proxy.");
  });

  app.get("/api/v1/health", async () => ({ ok: true, version: deps.version }));

  app.post("/api/v1/auth/pairing", async () => ({ code: auth.createPairingCode() }));

  app.post("/api/v1/auth/exchange", async (req, reply) => {
    const { code } = exchangeBody.parse(req.body);
    const session = auth.exchange(code);
    if (!session) return fail(reply, 401, "BAD_CODE", "This sign-in link has expired. Open Smart Proxy again from the application menu.");
    reply.header("Set-Cookie", `${COOKIE_NAME}=${session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200`);
    return { ok: true };
  });

  app.post("/api/v1/auth/logout", async (req, reply) => {
    auth.revoke(sessionOf(req));
    reply.header("Set-Cookie", `${COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
    return { ok: true };
  });

  app.get("/api/v1/capabilities", async () => ({
    platform: process.platform,
    adapter: await manager.capabilities(),
    modes: [
      { id: "local-proxy", name: "One-click local proxy", available: true },
      { id: "computer-provides", name: "Computer provides proxy", available: true },
      { id: "phone-provides", name: "Phone provides proxy", available: true },
      { id: "existing-proxy", name: "Use existing proxy", available: true },
    ],
    fullDeviceRouting: { supported: false, reason: "Full-device (TUN) routing is not implemented. Smart Proxy only changes the system proxy setting." },
    verifiedPlatforms: ["linux"],
    notes: [
      "Terminal tools, apt and some applications ignore the desktop proxy setting.",
      "Smart Proxy does not decrypt HTTPS and never installs a certificate.",
    ],
  }));

  app.get("/api/v1/status", async () => manager.status());
  app.get("/api/v1/sessions/current", async () => manager.status());
  app.get("/api/v1/statistics", async () => ({ local: manager.status().stats, sharing: sharing.status().stats }));

  app.post("/api/v1/sessions/plan", async () => manager.plan());
  app.post("/api/v1/network/discover", async (req) => {
    const body = z.object({ pacUrl: z.string().url().max(1024).optional() }).strict().parse(req.body ?? {});
    const res = await discoverNetworkProxy(body.pacUrl);
    if (!res.found) return res;
    return { found: true, source: res.source, pacUrl: res.pacUrl, sampleProxies: res.sampleProxies };
  });

  app.post("/api/v1/sessions/connect", async (req, reply) => {
    const body = connectBody.parse(req.body ?? {});
    const result = await manager.connect(body);
    if (result.status === "permission-required") return reply.code(409).send({ error: { code: "PERMISSION_REQUIRED", message: "Smart Proxy needs your permission to change the system proxy." }, plan: result.plan });
    return manager.status();
  });
  app.post("/api/v1/sessions/disconnect", async () => {
    await manager.disconnect();
    return manager.status();
  });
  app.post("/api/v1/recovery/restore", async (req) => {
    const { force } = recoverBody.parse(req.body ?? {});
    await manager.recover(force ?? false);
    return manager.status();
  });

  const publicSettings = () => {
    const s = settings.get();
    return {
      permissionGranted: s.permissionGranted,
      allowSystemDnsFallback: s.allowSystemDnsFallback,
      preferredPort: s.preferredPort,
      autoReconnect: s.autoReconnect,
      interfacePreference: s.interfaceOrder[0] ?? "ethernet",
      upstream: s.upstream,
      passwordStorage: secrets.persistent ? "keyring" : "session-only",
    };
  };
  const requireDisconnected = () => {
    const state = manager.status().state;
    if (state !== "DISCONNECTED" && state !== "ERROR") throw new SessionError("INVALID_STATE", "Disconnect first, then change this setting.");
  };

  app.get("/api/v1/settings", async () => publicSettings());
  app.put("/api/v1/settings", async (req) => {
    const patch = settingsBody.parse(req.body);
    if (patch.preferredPort !== undefined) requireDisconnected();
    const { interfacePreference, ...rest } = patch;
    await settings.update({ ...rest, ...(interfacePreference ? { interfaceOrder: ORDERS[interfacePreference] as ("ethernet" | "wifi" | "usb")[] } : {}) });
    return publicSettings();
  });
  app.post("/api/v1/settings/revoke-permission", async () => {
    requireDisconnected();
    await settings.update({ permissionGranted: false });
    return publicSettings();
  });

  app.put("/api/v1/upstream", async (req) => {
    requireDisconnected();
    const body = upstreamBody.parse(req.body);
    await settings.update({ upstream: { enabled: true, type: body.type, host: body.host, port: body.port, username: body.username } });
    if (body.username === undefined) await secrets.delete("upstream");
    else if (body.password !== undefined) await secrets.set("upstream", body.password).catch(() => undefined);
    return publicSettings();
  });
  app.post("/api/v1/upstream/enabled", async (req) => {
    requireDisconnected();
    const { enabled } = z.object({ enabled: z.boolean() }).strict().parse(req.body);
    const current = settings.get().upstream;
    if (!current) throw new SessionError("NO_UPSTREAM", "No upstream proxy is configured.", 400);
    await settings.update({ upstream: { ...current, enabled } });
    return publicSettings();
  });
  app.delete("/api/v1/upstream", async () => {
    requireDisconnected();
    await settings.update({ upstream: null });
    await secrets.delete("upstream");
    return publicSettings();
  });
  app.post("/api/v1/upstream/test", async (req) => {
    const { phone, ...cfg } = testBody.parse(req.body);
    return diagnoseUpstream(cfg, { phone });
  });

  app.get("/api/v1/profiles", async () => ({ profiles: await profiles.list(), activeProfileId: settings.get().upstream?.profileId ?? null }));
  app.post("/api/v1/profiles", async (req, reply) => reply.code(201).send(await profiles.create(profileInputSchema.parse(req.body))));
  app.get("/api/v1/profiles/:id", async (req) => profiles.get(idParam.parse(req.params).id));
  app.put("/api/v1/profiles/:id", async (req) => {
    const { id } = idParam.parse(req.params);
    if (settings.get().upstream?.profileId === id) requireDisconnected();
    return profiles.update(id, profileInputSchema.parse(req.body));
  });
  app.delete("/api/v1/profiles/:id", async (req) => {
    const { id } = idParam.parse(req.params);
    if (settings.get().upstream?.profileId === id) {
      requireDisconnected();
      await settings.update({ upstream: null });
    }
    await profiles.delete(id);
    return { ok: true };
  });
  app.post("/api/v1/profiles/:id/test", async (req) => {
    const { id } = idParam.parse(req.params);
    const body = profileTestBody.parse(req.body ?? {});
    const p = await profiles.get(id);
    const password = body.password ?? (await profiles.password(id));
    return diagnoseUpstream(
      { type: p.protocol, host: p.host, port: p.port, username: p.username ?? undefined, password },
      { phone: p.kind === "phone" },
    );
  });
  app.post("/api/v1/profiles/:id/activate", async (req) => {
    requireDisconnected();
    const { id } = idParam.parse(req.params);
    const p = await profiles.get(id);
    await settings.update({
      upstream: {
        enabled: true, type: p.protocol, host: p.host, port: p.port, username: p.username ?? undefined,
        secretName: p.authEnabled ? (profiles.secretNameOf(id) ?? undefined) : undefined, profileId: id,
      },
    });
    return publicSettings();
  });
  app.get("/api/v1/history", async () => ({ sessions: history.recent(50) }));

  app.get("/api/v1/network/interfaces", async () => {
    const list = listInterfaces(settings.get().interfaceOrder);
    return { interfaces: list, recommended: chooseInterface(list)?.name ?? null };
  });
  app.get("/api/v1/network/active", async () => {
    const list = listInterfaces(settings.get().interfaceOrder);
    return { active: list.find((i) => i.isDefaultRoute) ?? null, recommended: chooseInterface(list) };
  });
  app.post("/api/v1/network/refresh", async () => {
    network.check();
    const list = listInterfaces(settings.get().interfaceOrder);
    return { interfaces: list, recommended: chooseInterface(list)?.name ?? null };
  });

  app.get("/api/v1/sharing/status", async () => sharing.status());
  app.post("/api/v1/sharing/start", async (req) => {
    await sharing.start(sharingStartBody.parse(req.body));
    return sharing.status();
  });
  app.post("/api/v1/sharing/stop", async () => {
    await sharing.stop();
    return sharing.status();
  });
  app.get("/api/v1/sharing/credentials", async (_req, reply) => {
    const c = sharing.getCredentials();
    if (!c) return fail(reply, 409, "NOT_RUNNING", "Sharing is not running.");
    return c;
  });
  app.get("/api/v1/sharing/qr", async (_req, reply) => reply.type("image/svg+xml").send(await sharing.qrSvg()));
  app.post("/api/v1/sharing/approve", async (req) => {
    sharing.approveDevice(approveBody.parse(req.body).ip);
    return sharing.status();
  });
  app.get("/api/v1/devices", async () => ({ devices: sharing.status().clients }));
  app.post("/api/v1/devices/:id/revoke", async (req, reply) => {
    const { id } = clientIdParam.parse(req.params);
    return sharing.revokeClient(id) ? { ok: true } : fail(reply, 404, "NOT_FOUND", "No such device.");
  });
  app.post("/api/v1/sessions/reconnect", async () => {
    await manager.reconnect("manual retry");
    return manager.status();
  });

  app.get("/api/v1/diagnostics", async () => ({
    agent: { version: deps.version, node: process.version, platform: process.platform, uptimeSeconds: Math.round(process.uptime()) },
    capabilities: await manager.capabilities(),
    status: manager.status(),
    sharing: sharing.status(),
    network: listInterfaces(settings.get().interfaceOrder).map(({ name, type, cidr, isDefaultRoute, isPrivate }) => ({ name, type, cidr, isDefaultRoute, isPrivate })),
    dns: deps.resolver ? deps.resolver.stats : null,
    secretStorage: secrets.persistent ? "keyring" : "session-only",
    settings: publicSettings(),
  }));

  app.get("/api/v1/events", { websocket: true }, (socket, req) => {
    // Browsers always send Origin on WebSocket handshakes; the onRequest hook already validated it if present.
    if (req.headers.origin === undefined || !auth.isValidSession(sessionOf(req))) {
      socket.close(4401, "unauthorized");
      return;
    }
    const send = () => socket.readyState === 1 && socket.send(JSON.stringify({ type: "status", data: manager.status() }));
    const sendSharing = () => socket.readyState === 1 && socket.send(JSON.stringify({ type: "sharing", data: sharing.status() }));
    manager.on("status", send);
    sharing.on("status", sendSharing);
    const timer = setInterval(() => {
      send();
      sendSharing();
    }, 2000);
    send();
    sendSharing();
    socket.on("close", () => {
      manager.off("status", send);
      sharing.off("status", sendSharing);
      clearInterval(timer);
    });
    socket.on("error", () => socket.close());
  });

  if (deps.staticDir) registerStatic(app, deps.staticDir);
  else app.setNotFoundHandler((_req, reply) => fail(reply, 404, "NOT_FOUND", "Not found."));
  return app;
}

function registerStatic(app: FastifyInstance, root: string): void {
  const base = path.resolve(root);
  app.setNotFoundHandler(async (req, reply) => {
    const urlPath = decodeURIComponent(req.url.split("?")[0] ?? "/");
    if (req.method !== "GET" || urlPath.startsWith("/api/")) {
      return reply.code(404).send({ error: { code: "NOT_FOUND", message: "Not found." } });
    }
    const wanted = path.resolve(base, "." + (urlPath === "/" ? "/index.html" : urlPath));
    const inside = wanted === base || wanted.startsWith(base + path.sep);
    let file = inside ? wanted : path.join(base, "index.html");
    try {
      if (!(await stat(file)).isFile()) file = path.join(base, "index.html");
    } catch {
      file = path.join(base, "index.html");
    }
    try {
      const data = await readFile(file);
      return reply.type(MIME[path.extname(file)] ?? "application/octet-stream").send(data);
    } catch {
      return reply.code(404).send({ error: { code: "NOT_FOUND", message: "Dashboard files are missing." } });
    }
  });
}
