# Technical decisions

| Decision | Choice | Reason |
|---|---|---|
| Language/runtime | TypeScript (strict, ESM), Node.js 22 LTS | Master plan Part 0; Ubuntu 24.04 apt ships Node 18, so the `.deb` bundles Node 22. |
| API framework | Fastify 5 | Hooks for Host/Origin checks, first-class WebSocket plugin, maintained. |
| Validation | zod | One schema per request body. |
| Proxy engine | Custom, built on `node:http`/`node:net`, behind a `ProxyEngine` interface | Needs per-connection address checks and "connect to the checked IP"; off-the-shelf proxies do not offer that. No crypto is implemented. |
| DNS | Own minimal RFC 8484 client (wire format, POST) via `fetch` to resolver IPs | No dependency; resolvers addressed by IP avoid bootstrap DNS. |
| System proxy | `gsettings` via `execFile` with fixed argument lists | No shell string, no browser-derived argv. |
| Persistence | Protected JSON (mode 0600) in XDG dirs | SQLite arrives with profiles (Phase 3). |
| Secrets | `secret-tool` (Secret Service) when present, else memory only | Plan section 33. |
| Dashboard | React 19 + Vite, served by the agent | Plan section 12. |
| Adapters | `services/local-agent/src/adapters/<os>` behind a `SystemProxyAdapter` interface | Keeps OS code out of business logic; can move to top-level `adapters/` when more OSes exist. |
| Auth | One-time pairing code in URL fragment → `HttpOnly; SameSite=Strict` cookie; admin token file in `$XDG_RUNTIME_DIR` for the launcher | Plan section 16. |
| Recovery | Persisted ownership state + `smartproxy restore` (idempotent), run from `ExecStartPre` and `ExecStopPost` | Plan section 19. |
| Packaging | `dpkg-deb` with bundled Node and production `node_modules` | Self-contained, no apt Node dependency. |
