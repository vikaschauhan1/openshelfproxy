# Installation guide

Supported and verified in version 1: **Ubuntu 24.04 (x86_64) with the GNOME desktop.** Windows and macOS sections below describe unverified (NOT RUN) packages; other desktops and distributions are not supported yet; see [platform-compatibility.md](platform-compatibility.md).

## Install

1. Download `smart-proxy_0.2.0_amd64.deb` and its `.sha256` file. Check it: `sha256sum -c smart-proxy_0.2.0_amd64.deb.sha256`.
2. Install: `sudo apt install ./smart-proxy_0.2.0_amd64.deb` (or open the file with the system package installer).
3. Installation starts a background agent at login but **does not change any proxy setting**.
4. Log out and back in once (or run `systemctl --user start smartproxy`).
5. Open **Smart Proxy** from the application menu. Your browser opens the dashboard.
6. Confirm the top right shows **Agent: Ready**.

The package bundles its own Node.js 22 runtime, so no Node.js installation is needed. Recommended: `libsecret-tools` for storing an upstream proxy password in the system keyring.

## Where things go

| Item | Location |
|---|---|
| Program | `/opt/smart-proxy/` (command: `/usr/bin/smartproxy`) |
| Background service | `/usr/lib/systemd/user/smartproxy.service` |
| Settings | `~/.config/smart-proxy/settings.json` |
| Backup of your proxy settings (only while connected) | `~/.local/state/smart-proxy/state.json` |
| Logs | `journalctl --user -u smartproxy` |

## Uninstall

`sudo apt remove smart-proxy`

Before removal the agent is stopped, which restores your previous proxy settings if Smart Proxy was connected. Your own settings files in `~/.config/smart-proxy` are kept; delete that folder if you want them gone. Nothing unrelated to Smart Proxy is touched.

## If installation fails

- Missing dependencies: run `sudo apt -f install`.
- Check the service: `systemctl --user status smartproxy` and `journalctl --user -u smartproxy -n 100`.
- See [troubleshooting.md](troubleshooting.md).

## Windows (NOT RUN: written on Linux, never installed on Windows)

Build (on Windows with Node 22 x64 and Inno Setup 6): `powershell -File packaging\windows\build-installer.ps1`. This produces `dist-win\SmartProxy-Setup-<version>-x64.exe` and a `.sha256` file. Without `WINDOWS_CERT_PFX`/`WINDOWS_CERT_PASSWORD` it is unsigned and SmartScreen will warn.

- Per-user install, no administrator prompt, into `%LOCALAPPDATA%\Programs\SmartProxy`.
- Autostart at login through `HKCU\...\Run` (agent and watchdog). Before every start `smartproxy restore` runs.
- Start-menu **Smart Proxy** runs `smartproxy open`.
- Settings: `%APPDATA%\SmartProxy`; backup while connected: `%LOCALAPPDATA%\SmartProxy\state\state.json`.
- Uninstall (Settings > Apps): stops the agent, runs `smartproxy restore`, removes autostart entries. Settings in `%APPDATA%\SmartProxy` are kept.
- If something goes wrong, run `"%LOCALAPPDATA%\Programs\SmartProxy\bin\smartproxy.cmd" restore`.

## macOS (NOT RUN: written on Linux, never installed on macOS)

Build (on macOS with Node 22 of the target architecture): `bash packaging/macos/build-dmg.sh`. Produces `dist-mac/SmartProxy-<version>-<arch>.dmg`. Signing needs `SIGN_IDENTITY`; notarization also needs `APPLE_ID`, `APPLE_TEAM_ID`, `APPLE_APP_PASSWORD`. Without them the steps are skipped and Gatekeeper blocks the unsigned app by default.

- Drag **Smart Proxy** to Applications and open it once: it installs two per-user LaunchAgents (`com.smartproxy.agent` with `KeepAlive`, and `com.smartproxy.watchdog`) and opens the dashboard. No sudo.
- The agent wrapper runs `smartproxy restore` before every start.
- Settings: `~/Library/Application Support/SmartProxy`; logs: `~/Library/Logs/SmartProxy`.
- Uninstall: run `Uninstall Smart Proxy.sh` from the dmg (removes the LaunchAgents and restores proxy settings), then move the app to the Trash.
- Manual restore: `/Applications/Smart\ Proxy.app/Contents/Resources/bin/smartproxy restore`.

## Other Linux packages (NOT RUN)

- `.rpm`: `bash packaging/linux/build-rpm.sh` (needs `rpmbuild`).
- AppImage: `bash packaging/linux/build-appimage.sh` (needs `appimagetool`, which you install yourself; the script never downloads it). An AppImage has no systemd unit: the agent runs only while the AppImage is open, and `smartproxy restore` runs at launch.
