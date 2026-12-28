# Installation guide

Pick your system and follow its section from top to bottom. Each one has the same steps: **download, check, install, open, confirm, uninstall**.

| System | Status | File to download from the [**Releases page**](https://github.com/vikaschauhan1/openshelfproxy/releases/latest) |
|---|---|---|
| [Ubuntu 24.04 + GNOME](#ubuntu-2404-gnome) (64-bit Intel/AMD) | **Tested** | `smart-proxy_0.2.0_amd64.deb` |
| [Windows 10 / 11](#windows-10--11) (64-bit) | Preview, not yet tested on a real PC | `SmartProxy-Setup-0.2.0-x64.exe` |
| [macOS 12 or newer](#macos) | Preview, not yet tested on a real Mac | `SmartProxy-0.2.0-arm64.dmg` (Apple Silicon: M1, M2, M3, M4) or `SmartProxy-0.2.0-x64.dmg` (Intel) |

**Where is the Releases page?** On GitHub, open this repository and click **Releases** in the right-hand column, or go straight to <https://github.com/vikaschauhan1/openshelfproxy/releases>. If it says "There aren't any releases here", the maintainer has not published one yet; see [publishing-to-github.md](publishing-to-github.md).

Nothing else has to be installed on any of them: the download includes everything it needs. Installing never changes your proxy settings; that only happens when you click **Connect** and **Allow**. Other Linux desktops (KDE and others) are not supported; see [platform-compatibility.md](platform-compatibility.md).

Each release file has a matching `.sha256` file. Checking it is optional but recommended, because the Windows and macOS files are not signed.

---

## Ubuntu 24.04 (GNOME)

### 1. Download
From the **Releases** page download `smart-proxy_0.2.0_amd64.deb` (and `smart-proxy_0.2.0_amd64.deb.sha256` if you want to check it).

### 2. Check (optional)
Open a terminal in the folder where you saved it and run:
```
sha256sum -c smart-proxy_0.2.0_amd64.deb.sha256
```
It should print `smart-proxy_0.2.0_amd64.deb: OK`.

### 3. Install
Double-click the `.deb` file, click **Install**, and type your password. Or, in a terminal:
```
sudo apt install ./smart-proxy_0.2.0_amd64.deb
```
Then log out and back in once (or run `systemctl --user start smartproxy`).

### 4. Open
Press the **Super key** (the logo key), type **Smart Proxy**, and click the icon. Your browser opens the Smart Proxy page.

### 5. Confirm
The top right of the page says **Agent: Ready**. Now click **Connect**, then **Allow**.

### Where things go
| Item | Location |
|---|---|
| Program | `/opt/smart-proxy/` (command: `smartproxy`) |
| Background service | `/usr/lib/systemd/user/smartproxy.service` |
| Settings | `~/.config/smart-proxy/` |
| Backup of your proxy settings (only while connected) | `~/.local/state/smart-proxy/state.json` |
| Logs | `journalctl --user -u smartproxy` |

### Uninstall
```
sudo apt remove smart-proxy
```
If Smart Proxy was connected, your previous proxy settings are put back first. Your settings folder is kept; delete `~/.config/smart-proxy` if you want it gone.

### If installation fails
- Missing dependencies: `sudo apt -f install`.
- Check the service: `systemctl --user status smartproxy` and `journalctl --user -u smartproxy -n 100`.
- Emergency restore: `smartproxy restore`.

---

## Windows 10 / 11

> **Preview.** This installer has not yet been tested on a real Windows PC and is **not signed**, so Windows will show a warning. Write down your current proxy settings first (Settings, Network & Internet, Proxy) so you can put them back by hand if anything goes wrong.

### 1. Download
From the **Releases** page download `SmartProxy-Setup-0.2.0-x64.exe` (and `SmartProxy-Setup-0.2.0-x64.exe.sha256` if you want to check it). Only download it from the official Releases page.

### 2. Check (optional)
Open **PowerShell** in the folder where you saved the files and run:
```
(Get-FileHash .\SmartProxy-Setup-0.2.0-x64.exe -Algorithm SHA256).Hash
Get-Content .\SmartProxy-Setup-0.2.0-x64.exe.sha256
```
The two values must be the same (ignore upper or lower case).

### 3. Install
1. Double-click `SmartProxy-Setup-0.2.0-x64.exe`.
2. Windows may say **"Windows protected your PC"**. This is because the installer is not signed. Click **More info**, then **Run anyway**.
3. Click **Next** and **Install**. It installs only for you and does **not** ask for an administrator password.
4. Click **Finish**. Smart Proxy starts by itself now and every time you sign in to Windows.

### 4. Open
Open the **Start menu**, type **Smart Proxy**, and click it. Your browser opens the Smart Proxy page.

### 5. Confirm
The top right of the page says **Agent: Ready**. Now click **Connect**, then **Allow**.

### Where things go
| Item | Location |
|---|---|
| Program | `%LOCALAPPDATA%\Programs\SmartProxy` |
| Starts at sign-in | Registry `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` (entries `SmartProxyAgent` and `SmartProxyWatchdog`) |
| Settings | `%APPDATA%\SmartProxy` |
| Backup of your proxy settings (only while connected) | `%LOCALAPPDATA%\SmartProxy\state\state.json` |

To open a folder, press Win+R, paste the path (for example `%APPDATA%\SmartProxy`) and press Enter.

### Uninstall
Settings, **Apps**, **Installed apps**, **Smart Proxy**, **Uninstall**. This stops Smart Proxy, puts your proxy settings back, and removes it from startup. Your settings folder is kept; delete `%APPDATA%\SmartProxy` if you want it gone.

### If installation fails or something goes wrong
- Run the installer again, or restart the PC and sign in.
- Emergency restore (Command Prompt):
  ```
  "%LOCALAPPDATA%\Programs\SmartProxy\bin\smartproxy.cmd" restore
  ```
- Or turn the proxy off by hand: Settings, Network & Internet, Proxy, switch off **Use a proxy server** and **Use setup script**.
- A proxy set by your organisation (group policy) cannot be changed by Smart Proxy. It says so and changes nothing.

---

## macOS

> **Preview.** This app has not yet been tested on a real Mac and is **not signed or notarized**, so macOS will block it at first. Write down your current proxy settings first (System Settings, Network, your connection, Details, Proxies) so you can put them back by hand if anything goes wrong.

### 1. Download
Find out which Mac you have: Apple menu, **About This Mac**. If it says **Apple M1/M2/M3/M4** (a "chip"), download `SmartProxy-0.2.0-arm64.dmg`. If it says **Intel**, download `SmartProxy-0.2.0-x64.dmg`. Also download the matching `.sha256` file if you want to check it. Only download from the official Releases page.

### 2. Check (optional)
Open **Terminal** in the folder where you saved the files and run (use the file name you downloaded):
```
shasum -a 256 -c SmartProxy-0.2.0-arm64.dmg.sha256
```
It should print `SmartProxy-0.2.0-arm64.dmg: OK`.

### 3. Install
1. Double-click the `.dmg` file. A window opens.
2. Drag **Smart Proxy** onto the **Applications** folder shown in that window.
3. Close the window and eject the disk image (the eject button next to it in Finder).

### 4. Open (the first time is different)
macOS blocks unsigned apps on a normal double-click, so:
1. Open **Applications**, **right-click** (or Control-click) **Smart Proxy**, and choose **Open**.
2. In the warning box click **Open**.
3. If macOS still refuses: open **System Settings**, **Privacy & Security**, scroll down to the message about Smart Proxy, and click **Open Anyway**, then enter your password.

The first run sets Smart Proxy up to start whenever you sign in (no administrator password is needed) and opens your browser on the Smart Proxy page. Later you can open it normally from Applications or Spotlight (Cmd+Space, type **Smart Proxy**).

### 5. Confirm
The top right of the page says **Agent: Ready**. Now click **Connect**, then **Allow**.

### Where things go
| Item | Location |
|---|---|
| Program | `/Applications/Smart Proxy.app` |
| Starts at sign-in | `~/Library/LaunchAgents/com.smartproxy.agent.plist` and `com.smartproxy.watchdog.plist` |
| Settings and backup | `~/Library/Application Support/SmartProxy` |
| Logs | `~/Library/Logs/SmartProxy` |

### Uninstall
1. Open the `.dmg` again and double-click **Uninstall Smart Proxy.sh** (or run `sh "Uninstall Smart Proxy.sh"` in Terminal). This stops Smart Proxy, puts your proxy settings back, and removes the startup helpers.
2. Drag **Smart Proxy** from Applications to the Trash.

Your settings folder is kept; delete `~/Library/Application Support/SmartProxy` if you want it gone.

### If installation fails or something goes wrong
- Open Smart Proxy from Applications again.
- Emergency restore (Terminal):
  ```
  /Applications/Smart\ Proxy.app/Contents/Resources/bin/smartproxy restore
  ```
- Or turn the proxy off by hand: System Settings, Network, your connection, Details, Proxies, switch everything off.
- macOS cannot clear a proxy address once one was set, so after disconnecting a switched-off `127.0.0.1` entry may remain. It does nothing.

---

## More help

- [Getting started](getting-started.md): a gentler walk-through, including sharing with a phone.
- [Troubleshooting](troubleshooting.md) and the **Help & User Guide** tab inside the app.

## For developers: building the installers yourself

You normally do **not** need this; download the ready-made files above.

| Output | Build on | Command |
|---|---|---|
| `.deb` | Ubuntu | `npm run build:ubuntu-deb` |
| Windows `.exe` | Windows with Node 22 x64 and Inno Setup 6 | `powershell -File packaging\windows\build-installer.ps1` |
| macOS `.dmg` | macOS with Node 22 for the same CPU type | `bash packaging/macos/build-dmg.sh` |
| `.rpm` | Linux with `rpmbuild` | `bash packaging/linux/build-rpm.sh` |
| AppImage | Linux with `appimagetool` (you install it; the script never downloads it) | `bash packaging/linux/build-appimage.sh` |

Signing is optional. Without it the Windows installer triggers SmartScreen and the macOS app is blocked by Gatekeeper. Windows: set `WINDOWS_CERT_PFX` and `WINDOWS_CERT_PASSWORD`. macOS: set `SIGN_IDENTITY`, and for notarization also `APPLE_ID`, `APPLE_TEAM_ID`, `APPLE_APP_PASSWORD`. See [release-process.md](release-process.md).

The `.rpm` and AppImage are less tested. An AppImage has no background service: the agent runs only while it is open, and `smartproxy restore` runs at launch.

Windows and macOS details: the Windows installer is per-user and starts an agent and a watchdog at sign-in; macOS installs two per-user LaunchAgents (the agent is kept alive by launchd). Both run `smartproxy restore` before every start, so a crash or power cut is undone at the next sign-in.
