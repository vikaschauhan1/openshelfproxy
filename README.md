# Smart Proxy

One-click local proxy for **Ubuntu (GNOME), Windows and macOS**. Smart Proxy runs a loopback-only HTTP/HTTPS proxy with DNS over HTTPS (and an optional upstream HTTP or SOCKS5 proxy), and safely backs up, applies and restores your desktop proxy settings. Controlled from a browser dashboard served by a local agent.

Version 0.2.0. Modes: one-click local proxy, computer provides proxy (LAN sharing, HTTP/SOCKS5), phone provides proxy and existing proxy (saved profiles).

| System | Status |
|---|---|
| **Ubuntu 24.04 + GNOME** | Tested by hand on real hardware. Installer: `.deb` (also `.rpm` and AppImage, less tested). |
| **Windows 10/11 (x64)** | Code and installer (`.exe`) exist. **Preview: not yet tested on a real Windows PC.** Unsigned, so SmartScreen warns. |
| **macOS 12+ (Apple Silicon and Intel)** | Code and installer (`.dmg`) exist. **Preview: not yet tested on a real Mac.** Unsigned and not notarized, so Gatekeeper blocks it at first. |
| Other Linux desktops (KDE, etc.) | Not supported; the app says so and changes nothing. |

Full-device (VPN-style) routing is **not implemented** on any system. See [docs/platform-compatibility.md](docs/platform-compatibility.md).

## Just want to use it? (no technical knowledge needed)

Download the file for your system from the **[Releases page](https://github.com/vikaschauhan1/openshelfproxy/releases/latest)** (on this repository, the **Releases** link in the right-hand column), then:

- **Ubuntu:** double-click the `.deb` file, click **Install**. Log out and in once. Press the Super key, type **Smart Proxy**, open it.
- **Windows:** run `SmartProxy-Setup-0.2.0-x64.exe` (click *More info, Run anyway* if SmartScreen warns). Open **Smart Proxy** from the Start menu.
- **macOS:** open the `.dmg` that matches your Mac, drag **Smart Proxy** to Applications, then right-click it, choose **Open**, and confirm. (Gatekeeper blocks unsigned apps on a normal double-click.)

Then click **Connect**, then **Allow**. Click **Disconnect** when done and your old settings come back.

Exact steps for each system (file names, checking the download, uninstalling): **[docs/installation-guide.md](docs/installation-guide.md)**. Full friendly steps for every system, including sharing with a phone: **[docs/getting-started.md](docs/getting-started.md)**. Publishing this project on GitHub: [docs/publishing-to-github.md](docs/publishing-to-github.md).

## Quick start (users)

See the [installation guide](docs/installation-guide.md) and [user guide](docs/user-guide.md). It is also available in the app under **Help & User Guide**.

## Development

Requires Node.js 22 LTS.

```
npm install
npm run typecheck
npm test            # unit, integration, API and security tests
npm run build       # agent + dashboard
npm run build:ubuntu-deb   # Windows: packaging\windows\build-installer.ps1, macOS: packaging/macos/build-dmg.sh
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

- `services/local-agent`: agent, proxy engine, DNS, system-proxy adapters (GNOME, Windows, macOS), recovery, API, CLI
- `apps/dashboard`: React dashboard
- `packaging/linux`, `packaging/windows`, `packaging/macos`: installers and background-service setup
- `docs/`: architecture, decisions, security, API, guides

## Docs

[architecture](docs/architecture.md) · [decisions](docs/technical-decisions.md) · [compatibility](docs/platform-compatibility.md) · [API](docs/api.md) · [security](docs/security.md) · [roadmap](docs/development-roadmap.md) · [troubleshooting](docs/troubleshooting.md)
