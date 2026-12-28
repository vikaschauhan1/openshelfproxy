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

## Download and install (no technical knowledge needed)

**Do not use the green "Code" button.** That downloads the program's source code, which cannot be installed. Use the **Releases** page instead.

1. Open the **[Releases page](https://github.com/vikaschauhan1/openshelfproxy/releases)** (also in the right-hand column of this page, under **Releases**).
2. Open the newest release, scroll to **Assets**, and click the file for your computer:

| Your computer | Direct download | After it downloads |
|---|---|---|
| **Ubuntu** (GNOME desktop) | [`smart-proxy_0.2.0_amd64.deb`](https://github.com/vikaschauhan1/openshelfproxy/releases/download/v0.2.0/smart-proxy_0.2.0_amd64.deb) | Double-click it, click **Install**, type your password, then log out and in once. |
| **Windows 10 / 11** | [`SmartProxy-Setup-0.2.0-x64.exe`](https://github.com/vikaschauhan1/openshelfproxy/releases/download/v0.2.0/SmartProxy-Setup-0.2.0-x64.exe) | Double-click it. If Windows warns, click **More info**, then **Run anyway**. |
| **Mac, Apple chip** (M1 to M4) | [`SmartProxy-0.2.0-arm64.dmg`](https://github.com/vikaschauhan1/openshelfproxy/releases/download/v0.2.0/SmartProxy-0.2.0-arm64.dmg) | Open it, drag **Smart Proxy** to Applications, right-click it, choose **Open**. |
| **Mac, Intel chip** | [`SmartProxy-0.2.0-x64.dmg`](https://github.com/vikaschauhan1/openshelfproxy/releases/download/v0.2.0/SmartProxy-0.2.0-x64.dmg) | Same as above. |

If a link says **404 / Not Found**, that file is not published yet. The Releases page lists what exists, and a file is missing when its automatic install test did not pass.

3. Press the **Super key** (Ubuntu), open the **Start menu** (Windows) or **Applications** (Mac), open **Smart Proxy**, click **Connect**, then **Allow**. Click **Disconnect** when you are done and your old settings come back.

**I downloaded the ZIP or cloned the code. What now?** That is the source code for developers. Ordinary users should use the files above instead. Developers: see [For developers](docs/installation-guide.md#for-developers-building-the-installers-yourself) and the Development section below.

Windows and Mac are **previews** (not yet tested by a person on a real machine, and unsigned). Ubuntu with GNOME is the tested system. Exact steps for each system: **[docs/installation-guide.md](docs/installation-guide.md)**. Gentler walk-through, including sharing with a phone: **[docs/getting-started.md](docs/getting-started.md)**.

**Maintainer:** if the Releases page is empty, publish a release: [docs/publishing-to-github.md](docs/publishing-to-github.md).

## npm package (preview)

When published, users with Node.js 22.13 or newer can install the package with `npm install -g openshelf-proxy`. Check the [npm package page](https://www.npmjs.com/package/openshelf-proxy) for availability.

Unlike the desktop installers, the npm package does not install a background service, application menu entry, or automatic crash recovery. Do not run it at the same time as another Smart Proxy installation. Run these commands in separate terminals:

1. `smartproxy watchdog` — keep this running to restore settings if the agent crashes.
2. `smartproxy start` — keep this running while using Smart Proxy.
3. `smartproxy open` — open the dashboard. Disconnect in the dashboard before stopping the agent and watchdog. If recovery is needed, run `smartproxy restore`.

Windows and macOS remain previews and require further platform testing. The npm package cannot provide VPN-style full-device routing.

Maintainers: see the [GitHub-only npm publishing steps](docs/publishing-to-npm.md). The workflow tests on Linux; resolve the failing platform checks and test npm installation on Windows and macOS before claiming support.

## More help

The [user guide](docs/user-guide.md) is also built into the app under **Help & User Guide**.

## Development

Requires Node.js 22.13 or newer.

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
