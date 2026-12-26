# Changelog

All notable changes to Smart Proxy. Versions follow [Semantic Versioning](https://semver.org/). Add new entries under "Unreleased" and rename that heading when releasing (see [docs/release-process.md](docs/release-process.md)).

## Unreleased

## 0.2.0

### Added
- **Computer provides proxy:** shares this computer's connection on one private LAN interface (HTTP proxy or SOCKS5), with generated credentials, one optional approved device (no password), same-subnet-only clients, brute-force lockout, connected-device list with revoke, traffic stats, reachability check, setup page and QR code that open on a phone (never containing the password).
- **Profiles (SQLite):** saved upstream profiles for "Phone provides proxy" and "Use existing proxy" with step-by-step tests (reachable, login, internet); passwords only in the keyring; recent-session history without destinations.
- **Network changes:** interface monitor, sharing rebinds when the address changes, local connection is re-checked with bounded exponential backoff, settings are restored if the connection cannot be recovered; `auto-reconnect` setting.
- Dashboard: four mode cards, sharing panel, profiles panel, network settings, session history.
- Docs: full-device routing design (not implemented), database, security for sharing.

### Changed after verification
- SQLite database is created owner-only (0600); keyring use is checked with a real write/read; DNS fallback setting applies without a restart; proxy-died watchdog is tested; preferred-port field added; MIT licence; guide screenshots; AppImage and RPM build.

### Not implemented
- Full-device (TUN) routing. Reported as unsupported.

## 0.1.0

### Added
- Local HTTP and CONNECT proxy bound to `127.0.0.1`, with connection limits, timeouts and an address guard (loopback, private, link-local, metadata addresses and local names are refused).
- DNS over HTTPS (RFC 8484) with cache, de-duplication and fallback resolver.
- Optional upstream HTTP (CONNECT, Basic auth) or SOCKS5 proxy; no direct fallback when the upstream is down.
- GNOME system proxy adapter with full backup, plan, verified apply and ownership-aware restore; `smartproxy restore [--force]`.
- systemd user unit that restores before start and after every stop or crash.
- Authenticated local API, WebSocket events and React dashboard with permission dialog, recovery and diagnostics.
- Ubuntu 24.04 `.deb` package.

### Added, not yet verified on real systems
- Windows (registry + WinINet) and macOS (`networksetup`) proxy adapters, unit-tested with fakes only.
- Windows Inno Setup installer, macOS app/dmg and LaunchAgents, `smartproxy watchdog` logic, `.rpm` and AppImage build scripts: written, **NOT RUN**.
- CI and release workflows: written, not yet executed on GitHub.

## Release notes template

```markdown
## Smart Proxy X.Y.Z

### Highlights
- ...

### Changes
- Added: ...
- Changed: ...
- Fixed: ...
- Security: ...

### Platforms and verification
| Platform | Artifact | Verified on a real machine? |
|---|---|---|
| Ubuntu 24.04 GNOME | smart-proxy_X.Y.Z_amd64.deb | yes / no |
| Windows 10/11 | SmartProxy-Setup-X.Y.Z-x64.exe | yes / no |
| macOS | SmartProxy-X.Y.Z-<arch>.dmg | yes / no |

Signed: yes / no (unsigned installers show OS warnings).
Checksums: see SHA256SUMS (`sha256sum -c SHA256SUMS`).

### Upgrade notes
- ...

### Known issues
- ...
```
