# Development roadmap

Source of truth: [SMART_PROXY_MASTER_PLAN.md](../SMART_PROXY_MASTER_PLAN.md). Part 0 (version 1) wins over later parts.

**Approval note:** the master plan asks for an assessment-only Phase 0 followed by an approval gate. The repository was empty, and the user asked for a plan *and* implementation in the same request, so Phase 0 is satisfied by this document plus `architecture.md` and `technical-decisions.md`, and Phase 1 starts immediately.

## Version 1 scope (Ubuntu + GNOME, Mode D)

HTTP proxy, HTTPS CONNECT, DNS over HTTPS, optional upstream HTTP/SOCKS5 proxy, GNOME system-proxy backup/apply/restore, `systemd` user service, `.deb`. No Windows/macOS/phone/LAN/SOCKS server/TUN/TLS interception.

## Phase 1 tasks (in order)

| # | Task | Main files | Exit evidence |
|---|---|---|---|
| 1 | Project setup, strict TS, redacting logger | root `package.json`, `tsconfig.base.json`, `util/logger.ts` | `npm run typecheck` |
| 2 | HTTP + CONNECT proxy, limits, address guard | `proxy/engine.ts`, `proxy/address-guard.ts` | proxy integration tests, acceptance #8 |
| 3 | DoH resolver (RFC 8484), TTL cache, fallback | `dns/*` | DNS unit tests |
| 4 | GNOME proxy backup/apply/verify/restore + `smartproxy restore` | `adapters/linux/gnome-proxy.ts`, `recovery/*`, `cli/*` | real `gsettings` tests on an isolated keyfile backend |
| 5 | `systemd` user service + crash recovery | `packaging/linux/smartproxy.service` | `ExecStartPre`/`ExecStopPost` restore, kill test |
| 6 | Authenticated API, WebSocket, React dashboard, permission dialog | `api/*`, `auth/*`, `sessions/*`, `apps/dashboard` | API tests, security tests |
| 7 | Optional upstream HTTP and SOCKS5 proxy | `proxy/upstream.ts` | upstream integration tests, acceptance #9/#10 |
| 8 | `.deb`, install/troubleshooting guides | `packaging/linux/*`, `docs/*` | `dpkg-deb` build + lint |

## Later phases

Phase 2 computer-as-server (LAN, auth, SOCKS5 server) → Phase 3 profiles/SQLite/phone upstream → Phase 4 Windows/macOS → Phase 5 network changes/USB → Phase 6 full-device routing → Phase 7 release engineering. See the master plan, sections 34–39.

## Test strategy

- Unit: address guard, DNS codec/cache, state machine, backup/restore logic, validation.
- Integration (real sockets, local test servers): HTTP, CONNECT, upstream HTTP/SOCKS5, limits, shutdown.
- Platform: real `gsettings` against `GSETTINGS_BACKEND=keyfile` in a temp dir, so the developer's real desktop settings are never touched.
- Security: unauthorized API, bad Origin/Host, SSRF targets, secret leakage in logs.
- Manual/device (marked `NOT RUN` until performed): Chrome/Firefox via system proxy, clean-install, reboot, second-device reachability, real upstream exit IP.

## Risks and open questions

- The only dev machine is the user's real desktop; live system-proxy tests need explicit user consent.
- No Node LTS package from apt (Ubuntu 24.04 ships Node 18): the `.deb` bundles its own Node runtime.
- Secret Service (`secret-tool`) may be absent: upstream password then lives in memory only.
- GNOME `gsettings` writes go through dconf; behaviour when `DBUS_SESSION_BUS_ADDRESS` is missing in the service environment must be verified on a clean install.

## Status by phase (updated 2026-12-26)

| Phase | Status |
|---|---|
| 1 Local proxy, Ubuntu | Done, verified on the dev machine |
| 2 Computer as proxy server | Implemented. Verified against a real second network stack (namespaces, different IP) over HTTP and SOCKS5. **A physical phone is NOT RUN** |
| 3 Phone as upstream, profiles, SQLite | Implemented. Verified against real HTTP and SOCKS5 upstream proxies in another network stack, including exit-IP and no-fallback checks. **A physical Android app is NOT RUN** |
| 4 Windows and macOS | Adapters, installers, watchdog written, unit-tested with fakes. **NOT RUN on real OS** |
| 5 Network changes and USB | Interface monitor, rebind, backoff reconnect implemented. Rebind on a real kernel address change, link down and link up verified. USB: interfaces are detected and labelled only; tethering modes NOT verified |
| 6 Full-device routing | **Not implemented**, reported unsupported. See [full-device-routing.md](full-device-routing.md) |
| 7 Release engineering | `.deb` built and installed locally; AppImage and `.rpm` build (AppImage agent starts). Workflows lint clean but **never executed on GitHub**; signing, upgrade/rollback and clean-VM install **NOT RUN** |
