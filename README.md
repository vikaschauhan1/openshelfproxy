# Smart Proxy

One-click local proxy for Ubuntu (GNOME). Smart Proxy runs a loopback-only HTTP/HTTPS proxy with DNS over HTTPS (and an optional upstream HTTP or SOCKS5 proxy), and safely backs up, applies and restores your desktop proxy settings. Controlled from a browser dashboard served by a local agent.

Version 0.2.0: Ubuntu 24.04 + GNOME is the verified platform. Modes: one-click local proxy, computer provides proxy (LAN sharing, HTTP/SOCKS5), phone provides proxy and existing proxy (saved profiles). Windows and macOS code and installers are written but **not yet run on those systems**. Full-device routing is **not implemented**. See [SMART_PROXY_MASTER_PLAN.md](SMART_PROXY_MASTER_PLAN.md) and [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md).

## Just want to use it? (no technical knowledge needed)

1. Download the `.deb` file from the **Releases** page and double-click it, then click **Install** (Ubuntu with the GNOME desktop only).
2. Press the Super key, type **Smart Proxy**, open it.
3. Click **Connect**, then **Allow**.

Full friendly steps, including sharing with a phone: **[docs/getting-started.md](docs/getting-started.md)**. Publishing this project on GitHub: [docs/publishing-to-github.md](docs/publishing-to-github.md).

## Quick start (users)

See the [installation guide](docs/installation-guide.md) and [user guide](docs/user-guide.md). It is also available in the app under **Help & User Guide**.

## Development

Requires Node.js 22 LTS.

```
npm install
npm run typecheck
npm test            # unit, integration, API and security tests
npm run build       # agent + dashboard
npm run build:ubuntu-deb
npm run test:network   # real two-network lab (no root, uses namespaces): sharing, upstreams, rebind
npm run test:ui        # real dashboard in headless Chrome (needs google-chrome)
```

Run the agent from source (against your real desktop, so it can change proxy settings after you click Allow):

```
node services/local-agent/dist/cli/main.js start
node services/local-agent/dist/cli/main.js open
```

To experiment without touching real desktop settings, use an isolated `gsettings` store:
`GSETTINGS_BACKEND=keyfile XDG_CONFIG_HOME=/tmp/sp XDG_STATE_HOME=/tmp/sp-state SMARTPROXY_DASHBOARD_PORT=18765 node ... start`.

## Layout

- `services/local-agent`: agent, proxy engine, DNS, GNOME adapter, recovery, API, CLI
- `apps/dashboard`: React dashboard
- `packaging/linux`: `systemd` unit, desktop entry, `.deb` build
- `docs/`: architecture, decisions, security, API, guides

## Docs

[architecture](docs/architecture.md) · [decisions](docs/technical-decisions.md) · [compatibility](docs/platform-compatibility.md) · [API](docs/api.md) · [security](docs/security.md) · [roadmap](docs/development-roadmap.md) · [troubleshooting](docs/troubleshooting.md)
