# Smart Proxy Development Status

## Current phase
Version 0.2.0: Phases 1–5 and 7 implemented as far as can be verified on one Linux machine; Phase 6 deliberately not implemented. See [docs/development-roadmap.md](docs/development-roadmap.md) for the per-phase table.

## Current task
Remaining verification needs hardware or other systems: a real phone, Windows, macOS, Fedora, a clean VM, root for the package lifecycle test, Firefox.

## Overall status
Version 1 (Phase 1) verified by the user on Ubuntu 24.04. Phases 2, 3, 5 implemented and tested with real sockets; **never tested with a real phone or second device**. Windows/macOS code written, **never run on those systems**. Full-device routing **not implemented**.

### Version 1 notes (historical)
Implementation complete for version 1 scope. **Not release-ready**: acceptance tests 5 (forced reboot), 7 (from another device), 9 (real exit IP), Firefox, and a clean-VM install are still NOT RUN.

## Completed
- [x] 1. Project setup: TypeScript strict, npm workspaces, redacting JSON logger
- [x] 2. HTTP + CONNECT proxy, connection limit, timeouts, address guard (loopback/private/link-local/metadata, IPv4-mapped IPv6, local names), connect-to-checked-IP
- [x] 3. DNS over HTTPS (RFC 8484 POST, TTL cache, in-flight de-dup, primary + fallback, optional system-DNS fallback off by default)
- [x] 4. GNOME proxy adapter (`gsettings` fixed argv): full backup, plan, apply, read-back verify, ownership-aware restore, `smartproxy restore [--force]`
- [x] 5. `systemd` user unit (`ExecStartPre`/`ExecStopPost` restore, `Restart=on-failure`), stale-state recovery at agent start, graceful-shutdown restore
- [x] 6. Authenticated API + WebSocket, pairing/cookie, Host/Origin checks, rate limits, React dashboard (permission dialog, recovery, settings, diagnostics, Help & User Guide with search/TOC)
- [x] 7. Upstream HTTP (CONNECT, Basic auth) and SOCKS5 (no-auth, user/pass), no direct fallback, password in Secret Service or memory
- [x] 8. `.deb` build script, desktop entry, icon, install/uninstall guides, troubleshooting, security, API docs

## In progress
- [ ] None

## Verification added after 0.2.0 build (2026-12-26)
Run without root using user+network namespaces (`tests/networking/`): a "computer" and a separate "phone" network stack joined by a veth pair, so the two have genuinely different IP addresses. Gsettings are isolated (keyfile backend).

| Test | Result | Evidence |
|---|---|---|
| Real second network device uses the shared proxy (HTTP): 407 without/with wrong password, 200 with, private and metadata targets refused, CONNECT tunnel, device list shows the phone's real IP, setup page + QR, no password in setup page | PASS | `npm run test:network` (61 checks) |
| SOCKS5 sharing: password, wrong password, no credentials, private destinations | PASS | same |
| Approved device without password, revoke, stop closes the port | PASS | same |
| Acceptance 7: dashboard and local proxy ports refused from the other device | PASS | same |
| Real kernel address change (renumber) moves sharing to the new address with the same credentials; link down gives NETWORK_LOST; link up resumes | PASS | same |
| Local session: Acceptance 3 restore, Acceptance 8 refusals | PASS | same |
| Real upstream proxies (pproxy HTTP and SOCKS5 with login in the other namespace): working, wrong password = AUTH_FAILED, unreachable | PASS | same |
| Acceptance 9: the target sees the upstream's IP, not ours (HTTP and SOCKS5) | PASS | same |
| Acceptance 10: upstream stopped gives 502 "will not connect directly" and the target received nothing | PASS | same |
| No destinations or passwords in the agent log | PASS | same |
| Real dashboard in headless Chrome: sign-in link, cookie flags, four modes, permission dialog and Cancel, connect, second Chrome follows the system proxy for http and https, counters rise, disconnect, port setting, sharing UI with QR, phone from another IP, revoke, profile test, guide search and images, diagnostics, no JS errors | PASS | `npm run test:ui` (22 checks), screenshots in `docs/images/` |
| Simulated power cut: SIGKILL while connected (PAC set before), next start restores exactly, repeat is a no-op | PASS | packaged bundle, isolated settings |
| Acceptance 2, Firefox: headless Firefox 147 (snap) through the live system proxy | **NOT VERIFIED** | the snap Firefox hung in this environment and was stopped; Chrome verified instead |
| AppImage builds and its agent starts (health, dashboard, restore) | PASS | built with appimagetool; launching it from a desktop file manager NOT RUN |
| `.rpm` builds (rpmbuild 4.18 unpacked locally); metadata and scriptlets inspected | PASS (build) | install on Fedora/RHEL NOT RUN |
| GitHub workflows lint clean | PASS | actionlint 1.7.12; never executed on GitHub |
| Package upgrade, rollback, uninstall-while-connected | **NOT RUN** | needs root; run `bash tests/packaging/deb-lifecycle.sh OLD.deb NEW.deb` |
| Clean Ubuntu install in a fresh VM | **NOT RUN** | needs a VM or container (none available, no root) |

Fixed during this verification: SQLite file was world-readable (now 0600), keyring is verified with a real write/read before use, DNS fallback setting applies live, proxy-died watchdog has a test, port field added, MIT licence added, SQLite warning silenced.

## Added in 0.2.0
- [x] Phase 2: sharing on a private LAN interface (HTTP + SOCKS5 server), generated credentials, one approved device, subnet filter, lockout, client list/revoke/stats, setup page + QR, reachability check, interface discovery
- [x] Phase 3: profiles in SQLite (`node:sqlite`), keyring secrets, step-by-step upstream diagnosis, session history, "phone provides" and "existing proxy" screens
- [x] Phase 4 (code only): Windows registry/WinINet adapter, macOS `networksetup` adapter, per-OS paths, `smartproxy watchdog`, Inno Setup/dmg/LaunchAgent scripts
- [x] Phase 5: network monitor, sharing rebind, backoff reconnect with restore-on-failure, auto-reconnect setting
- [x] Phase 7 (files only): CI/release workflows, rpm spec, AppImage script, version bump script, changelog, release process
- [ ] Phase 6: **not implemented** (design in [docs/full-device-routing.md](docs/full-device-routing.md))

## Pending
- [ ] Manual acceptance tests (below)
- [ ] Screenshots for the user guide (not captured; none are included, no placeholders for features that do not exist)
- [ ] CI workflow, `lintian` check, dependency audit in CI
- [ ] Phase 2 and later (see roadmap)

## Platform status
| Platform | Build | Install | Proxy server | System proxy | Full routing |
|---|---|---|---|---|---|
| Ubuntu 24.04 + GNOME x86_64 | PASS (`.deb` built, extracted bundle runs) | PASS (installed by user on dev machine, service active) | PASS (local) | PASS (real desktop, user-verified 2026-12-26) | Out of scope |
| Other Linux desktops | NOT RUN | NOT RUN | NOT RUN | Reports unsupported | Out of scope |
| Windows / macOS | Code written, unit-tested with fakes; NOT RUN on real OS | NOT RUN | NOT RUN | NOT RUN | |

## Tests
| Test suite | Result | Evidence |
|---|---|---|
| Type check (agent + dashboard) | PASS | `npm run typecheck` |
| Unit: address guard, DNS wire/cache/fallback | PASS | 44 tests |
| Integration: HTTP, CONNECT, limits, shutdown, counters, upstream HTTP/SOCKS5, auth, no-fallback | PASS | `test/proxy.test.ts`, 28 tests, real sockets, local servers |
| Platform: GNOME backup/apply/restore incl. PAC, diverged settings, mid-apply crash | PASS | `test/gnome-recovery.test.ts`, real `gsettings` on keyfile backend |
| Session lifecycle: cancel, connect, verify, rollback, stale recovery, RECOVERY_REQUIRED | PASS | `test/session.test.ts` |
| API/security: auth, Host/Origin, rebinding, rate limit, secrets, validation, WebSocket | PASS | `test/api.test.ts`, 25 tests |
| All automated (0.2.0) | PASS | 192 tests, 11 files (sharing 31, profiles/history/diagnosis 6, Windows/macOS fakes, reconnect, API) |
| Phase 2: HTTP/SOCKS5 sharing auth, 407, approved IP, subnet drop, lockout, revoke, per-device stats, setup page/QR, rebind on network change | PASS (automated, loopback aliases as LAN clients) | `test/sharing.test.ts` |
| Phase 2: a real second device reaches a controlled endpoint through the computer | **NOT RUN** | needs a phone/second device on the LAN |
| Phase 3: profile CRUD/test/activate, no secrets in responses, DB file 0600 | PASS (automated + live isolated agent) | `test/profiles.test.ts`, `test/api.test.ts` |
| Phase 3: traffic through a real Android proxy app | **NOT RUN** | needs a phone |
| Phase 5: reconnect/backoff, restore-on-failure, disconnect during retry | PASS (automated) | `test/session.test.ts` |
| Phase 5: real Wi-Fi switch / cable unplug / USB tethering | **NOT RUN** | |
| Live: real interface listing on the dev machine (`wlp0s20f3` wifi 192.168.29.147/24 recommended) | PASS | isolated agent |
| Packaged 0.2.0 `.deb` bundle starts (qrcode, SQLite, dashboard, DB mode 600) | PASS | extracted bundle, isolated settings |
| Windows/macOS adapters, installers, watchdog | NOT RUN on real OS | unit tests with fakes only |
| `.rpm`, AppImage builds; CI and release workflows | NOT RUN | tools missing / not pushed to GitHub |
| Live agent: auth flow, permission gate, connect, HTTP and HTTPS through proxy to example.com | PASS | isolated gsettings, port 18765 |
| Live: requests to `127.0.0.1`, `192.168.0.1`, `169.254.169.254`, `localhost` refused (acceptance 8) | PASS | HTTP 403; CONNECT refusals verified in tests |
| Live: proxy and dashboard bound to `127.0.0.1` only (acceptance 7, listener part) | PASS | `ss -ltn`. Probing from another device: NOT RUN |
| Live: SIGKILL under real systemd → settings restored, agent restarted (acceptance 4) | PASS | restored in 343 ms, identical to original; transient unit mirroring the shipped one |
| Live: restore after SIGKILL without systemd; repeat run is a no-op | PASS | identical settings |
| Acceptance 3 (exact restore incl. PAC) | PASS | automated + live |
| Acceptance 6 (Cancel changes nothing) | PASS | automated |
| Acceptance 10 (upstream down → error, no direct connection) | PASS | automated against dead upstream |
| Acceptance 9 (exit IP equals upstream's) | NOT RUN | only fake local upstreams used; needs a real upstream |
| Acceptance 1 (Ubuntu install, one Allow click) | PASS on the dev machine (not a clean VM) | user installed the `.deb`, clicked Connect then Allow |
| Real desktop, connected: mode `'manual'`, `127.0.0.1`/`localhost`/`192.168.0.1`/`169.254.169.254` refused (403), https example.com 200 | PASS | user terminal output 2026-12-26 (needs `curl --noproxy ''` because the shell sets `no_proxy`) |
| Real desktop: Disconnect restores exactly; `kill -9` while connected restores to `'none'`, diff IDENTICAL, service restarts (acceptance 3, 4) | PASS | user terminal output 2026-12-26 |
| Dashboard rendered in Chrome (Ready, Connected, live counters) | PASS | user screenshots |
| Acceptance 2 (Chrome/Firefox via system proxy) | PARTIAL | Chrome PASS (dashboard counters rose); Firefox NOT RUN |
| Acceptance 5 (forced reboot while connected) | NOT RUN | logic covered by startup/`ExecStartPre` restore tests; no reboot done |
| Shipped `.service` installed via `.deb` | PASS | `systemctl --user status` shows enabled and running; ExecStartPre ran |
| `lintian` | NOT RUN | not installed |

## Known issues
- `allowSystemDnsFallback` is read when the agent starts; changing it takes effect after restart (the UI says so).
- Changing `preferredPort` is accepted by the API but the dashboard has no control for it.
- Proxy-side health: if the proxy dies while connected, the 2 s watchdog restores settings and shows an error; this path has no dedicated test.
- The first-connect probe uses `1.1.1.1:443` and so needs that address reachable (or the upstream able to reach it).
- Only amd64 packages are built.
- `node:sqlite` is experimental in Node 22 (its warning is silenced in the agent).
- Changing the approved device or network while sharing rebinds the listener, which briefly closes connected clients.
- Sharing the interface address itself cannot be tested from the same computer (hairpin connections are refused by design).
- Interface type detection uses sysfs on Linux and name patterns elsewhere; USB tethering is only detected, not set up.


## Security concerns
- The local proxy has no password, so other programs run by the same user can use it (by design in Part 0).
- The admin token file in `$XDG_RUNTIME_DIR` is readable by processes running as the same user.
- Dependency audit not run.

## Decisions required
- Licence: MIT was chosen by the assistant; change `LICENSE` if you want something else.
- Whether to enable the service globally on install (currently yes, via `systemctl --global enable`; it does not change proxy settings).

## Next recommended task
Forced-reboot test while connected, Firefox, a real upstream, then a clean Ubuntu 24.04 VM install. Then add CI and begin Phase 2.

## Last updated
2026-12-26 (0.2.0)
