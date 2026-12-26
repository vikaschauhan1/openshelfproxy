# Platform compatibility

Legend: **Verified** = run on the real OS by a person. **Unit-tested (fake)** = exercised in automated tests against a fake command runner on Linux only. **NOT RUN** = written but never executed on that OS.

| Platform | System proxy adapter | Installer / package | Status |
|---|---|---|---|
| Ubuntu 24.04 + GNOME (x86_64) | Verified (real desktop, real `gsettings`) | `.deb` built and installed on the dev machine; clean-VM install NOT RUN | **Supported (version 1)** |
| Fedora / RHEL (GNOME) | Same GNOME adapter, NOT RUN there | `.rpm` builds (verified on Ubuntu with rpmbuild 4.18); install on Fedora NOT RUN | Experimental, unverified |
| Any Linux (AppImage) | Same GNOME adapter | AppImage builds and its agent starts (verified on Ubuntu); no autostart or crash-restore service | Unverified on other distributions |
| Other Linux desktops (KDE, etc.) | Reports unsupported, changes nothing | | Unsupported |
| Windows 10/11 (x64) | Registry (`reg.exe`) + WinINet refresh: unit-tested (fake registry); **NOT RUN on Windows** | Inno Setup `.iss` + PowerShell build script written, **NOT RUN** | Not verified |
| macOS 12+ (arm64, x64) | `networksetup`: unit-tested (fake); **NOT RUN on macOS** | App bundle, LaunchAgents, `.dmg` script written, **NOT RUN**; signing and notarization NOT RUN | Not verified |
| Linux ARM64 | Not built | | |

Windows and macOS also have a `smartproxy watchdog` (restores settings if the agent has been down for more than 3 seconds). Its decision logic is unit-tested; running it as a real login item or LaunchAgent is NOT RUN.

## Known platform limits

- **Windows:** the proxy is set per user in `HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings`. Machine-wide or Group-Policy-managed proxies are reported as unsupported. `chmod` is a no-op on Windows: private files rely on the per-user profile permissions (`%APPDATA%`, `%LOCALAPPDATA%`).
- **macOS:** every enabled network service is changed and restored. `networksetup` cannot clear a proxy host once set, so a service that never had a proxy keeps a disabled `127.0.0.1:<port>` entry after restore. It is switched off and not used.
- Unsigned Windows and macOS installers trigger SmartScreen and Gatekeeper warnings.
- Applications that ignore the system proxy (terminal tools, `apt`, some apps) are not covered; the dashboard says so.
- Tests that use real `gsettings` run on Linux only and are skipped elsewhere.
