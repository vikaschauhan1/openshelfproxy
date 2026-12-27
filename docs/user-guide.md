# Smart Proxy User Guide

Smart Proxy has four modes: **one-click local proxy**, **computer provides proxy** (share with a phone), **phone provides proxy**, and **use an existing proxy**. They are tested on **Ubuntu with the GNOME desktop**. **Windows and macOS versions exist but have not yet been tested on real Windows or Mac computers** (see *Windows and macOS* below), so use them only if you are willing to help test and know how to undo the settings by hand. **Full-device routing** (sending every program's traffic, not only those that follow the proxy setting) is not available.

## What Smart Proxy does

A proxy is a go-between: your browser asks the proxy to fetch a site for it. Smart Proxy runs a small proxy on **your own computer** and points your desktop's proxy setting at it, so browsers and other programs that follow that setting use it.

- It listens on `127.0.0.1` only. Nothing else on your network can use it.
- It looks up site names with **DNS over HTTPS** (Cloudflare, with Google as backup).
- Optionally it passes your traffic to **another proxy** (HTTP or SOCKS5) that you provide.
- It does **not** decrypt HTTPS and never installs a certificate.
- A web page cannot change system settings by itself. A small background program, the **agent**, does it after you click Allow.

Smart Proxy is not an anonymity or security guarantee. You are responsible for following local law and network rules.

## Install and first launch

Pick your system. Ubuntu is the tested one.

### Ubuntu (GNOME) — tested

1. Download the `.deb` file from the Releases page and double-click it, then click **Install** (or run `sudo apt install ./smart-proxy_0.2.0_amd64.deb`).
2. Log out and back in once.
3. Press the Super key, type **Smart Proxy**, and open it. The agent starts automatically and your browser opens the dashboard.
4. Check that the top right says **Agent: Ready**.

### Windows 10 or 11 — NOT YET TESTED on real Windows

1. Download `SmartProxy-Setup-<version>-x64.exe` from the Releases page. It is not signed, so Windows SmartScreen will warn you ("Windows protected your PC"). Only continue if you downloaded it from the official Releases page and checked its checksum.
2. Run it. It installs for your user only and does not ask for administrator rights.
3. Open **Smart Proxy** from the Start menu. The agent starts at every login. Your browser opens the dashboard.
4. Check that the top right says **Agent: Ready**.

### macOS — NOT YET TESTED on a real Mac

1. Download the `.dmg` that matches your Mac (Apple Silicon or Intel) from the Releases page. It is not signed or notarized, so macOS will refuse to open it at first. You would have to allow it in System Settings, Privacy & Security, which is a security risk: do this only for a file from the official Releases page.
2. Drag **Smart Proxy** to Applications and open it once. It sets itself up to start at login (no administrator password) and opens the dashboard.
3. Check that the top right says **Agent: Ready**.

If the page says it cannot reach the agent, see *Troubleshooting* below.

## Connect

![The home screen with four modes](images/home-disconnected.png)

1. Click **Connect**.
2. The first time, a window lists the exact settings that will change. Read it and click **Allow**. **Cancel** changes nothing.
![The permission window listing every change](images/permission-dialog.png)

3. Smart Proxy saves your current settings, starts the proxy (port 8080, or another free port), applies the system proxy, and checks that traffic really flows through it.
4. The status turns to **Connected** only after that check succeeds.

![Connected, with live counters](images/connected.png)

You never type an address or port.

### Which programs use it

Browsers set to "use system proxy settings" (Chrome, Edge, Safari and Firefox with that option) follow it. Terminal tools such as `curl`, `apt`, and some applications **ignore** the system proxy setting, so they are not covered.

### What changes on each system

- **Ubuntu (GNOME):** the GNOME proxy settings. Nothing else.
- **Windows:** your user's Internet Settings proxy (the same place as Settings, Network, Proxy). Your previous proxy, automatic-configuration script and bypass list are saved and put back.
- **macOS:** the proxy of every active network service (Wi-Fi, Ethernet…). Your previous values are saved and put back. macOS cannot clear a proxy address once set, so a service that had none keeps a switched-off `127.0.0.1` entry afterwards. It does nothing.

## Disconnect

Click **Disconnect**. Smart Proxy stops the proxy and puts back the exact settings you had before, including an existing proxy or PAC file. Wait for **Disconnected**.

If the agent stops unexpectedly, your settings are restored within a few seconds. If your computer loses power while connected, they are restored when you next log in.

## Computer provides proxy (share with a phone)

Choose **Computer provides proxy** to let a phone or another device use this computer's internet connection.

1. Connect the computer and the phone to the same Wi-Fi or LAN.
2. Choose the network, pick **HTTP proxy** (phone Wi-Fi settings only offer HTTP), and click **Start sharing**.
3. Smart Proxy shows the real server address, port, a generated username and password (with Copy buttons), and a QR code. The QR code opens a setup page on the phone with the steps. It does **not** configure the phone and does **not** contain the password.
4. **Android:** Settings → Wi-Fi → your network → Edit → Proxy → Manual, then enter the server and port. Android's Wi-Fi screen has no username or password, so open the setup page on the phone, copy the phone address it shows, and click **Approve this device** in Smart Proxy.
5. **iPhone:** Settings → Wi-Fi → ⓘ → HTTP Proxy → Configure Proxy → Manual. Enter the server and port, turn on **Authentication** and enter the username and password.
6. The **Connected devices** table shows each device's traffic. **Revoke** disconnects a device and blocks it until you stop sharing.
7. Click **Stop sharing** when finished. The password and any approval end with the session.

![Sharing is on: server, port, username, password hidden, QR code](images/sharing-running.png)

Safety rules:

- Only private home or office addresses (like `192.168.x.x`) can be shared. A network with a public address is refused, so this can never become an open proxy.
- Only devices on the same network can connect. Wrong passwords are rate limited (10 tries, then a 5-minute block).
- **Approving a device by address is weaker than a password.** An address can be copied or reassigned. Approve one device only, on a network you trust. A whole network is never approved.
- Requests to local and private addresses are always refused, so a connected device cannot reach other devices on your network through your computer.
- The Wi-Fi proxy setting on a phone applies to that Wi-Fi network only, not mobile data, and only to apps that follow it.
- If the phone cannot connect: check the computer's firewall (for example `sudo ufw allow from 192.168.1.0/24 to any port <port>`), that the phone and computer are on the same network, and that Wi-Fi "client isolation" is off. Smart Proxy can only check that the proxy answers on this computer.
- If your network changes (for example you move to another Wi-Fi), sharing moves to the new address and the endpoint shown is updated. The phone must then be set to the new address.

## Phone provides proxy

Your computer uses a proxy that runs on your phone, for example one that uses the phone's mobile data.

1. Install a proxy-server app you trust on the phone and review its permissions.
2. Start its HTTP or SOCKS5 server and note the address and port it shows for **Wi-Fi**.
3. Choose **Phone provides proxy**, add a profile with those details, and click **Test**. The test checks three things in order: the phone answers, the login is accepted, and traffic reaches the internet through it.
4. Click **Use**, then **Connect**.

![Testing a phone profile explains what is wrong](images/phone-profile-test.png)

iPhone has no built-in proxy server. Smart Proxy can use an endpoint from a compatible third-party app but does not turn an iPhone into a proxy. USB tethering does not make a phone a proxy server either, and USB support is limited to showing USB network connections.

## Saved profiles

Profiles (name, type, host, port, username) are stored in a protected database in `~/.config/smart-proxy/`. Passwords go to your system keyring, never to the database. You can add, edit, test, use and delete profiles under **Phone provides proxy** and **Use an existing proxy**. A **Recent sessions** list is under Diagnostics. It holds times, results and traffic totals only, never sites you visited.

## When your network changes

While connected, Smart Proxy checks the connection whenever your network changes (Wi-Fi switch, cable unplugged). With **auto-reconnect** on (Settings → Network) it retries with increasing waits, up to six times. If the connection cannot be restored, it puts your previous proxy settings back and shows an error, so you are never left with a broken setting. Click **Check connection** to test by hand.

## Not available yet

- **Full-device routing** (a VPN-style TUN interface for all programs): not implemented, because it needs administrator rights and careful route, DNS and leak handling that has not been built or tested.
- **Tested Windows and macOS support:** the code and installers are written but have **not been run** on those systems. See *Windows and macOS* in the FAQ.

## What it can and cannot unblock

| Type of block | Local proxy + DNS over HTTPS | With an upstream proxy outside the block |
|---|---|---|
| DNS-based block | Works | Works |
| Block by site name (TLS SNI) or IP address | Does not work | Works |
| Website refuses your country | Does not work | Works if the upstream is in an allowed country |

Traffic from the local proxy still leaves through this computer's internet connection. Smart Proxy never shows a site as unblocked unless a request to it succeeded.

## Use an upstream proxy

1. Open **Settings → Upstream proxy**.
2. Choose HTTP or SOCKS5, enter the host, port and optional username and password.
3. Click **Test connection**, then **Save**.
4. Click **Connect**. Your traffic now exits from the upstream proxy.

If the upstream stops working you will see a clear error. Smart Proxy **never** switches to a direct connection by itself. The upstream's operator can see which sites you visit, so use one you trust.

Passwords are stored in your system keyring. If none is available, the password is kept only until the agent restarts and is requested again.

## Safety rules built in

- Requests to this computer (`127.0.0.1`, `localhost`), private networks (such as `192.168.x.x`), link-local addresses and cloud metadata (`169.254.169.254`) are always refused.
- There are time limits and a connection limit.
- Full web addresses, headers and passwords are not written to logs.

## Settings

- **Permission**: withdraw your permission at any time. Smart Proxy then asks again before changing anything.
- **DNS fallback**: by default, if both DNS-over-HTTPS resolvers fail, Smart Proxy reports an error. You can allow normal system DNS instead; this is less private. It applies after the agent restarts.

## Recovery

If you or another program changed the proxy settings while Smart Proxy was connected, Smart Proxy does not overwrite your newer changes. The dashboard shows **Recovery required**. Choose **Restore my original settings** to go back to the settings from before Smart Proxy, or leave them as they are.

From a terminal you can also run `smartproxy restore` (safe to repeat) or `smartproxy restore --force`:

- **Ubuntu:** `smartproxy restore`
- **Windows:** `"%LOCALAPPDATA%\Programs\SmartProxy\bin\smartproxy.cmd" restore` (Command Prompt)
- **macOS:** `/Applications/Smart\ Proxy.app/Contents/Resources/bin/smartproxy restore` (Terminal)

If the agent is stopped or crashes, a small helper puts your settings back: the service on Ubuntu, a watchdog on Windows and macOS. If the computer loses power while connected, settings are restored at the next login.

## Troubleshooting

### The dashboard cannot reach the agent

- **Ubuntu:** run `systemctl --user status smartproxy` and `journalctl --user -u smartproxy -n 50`. Start it with `systemctl --user start smartproxy`.
- **Windows:** sign out and in again, or open **Smart Proxy** from the Start menu. Logs are in `%LOCALAPPDATA%\SmartProxy`.
- **macOS:** open **Smart Proxy** from Applications again. Logs are in `~/Library/Logs/SmartProxy`.

### Port 8765 is in use

Another program uses the dashboard port. Stop it, or check whether Smart Proxy is already running.

### The page asks me to sign in

For security the dashboard needs a one-time link. Open Smart Proxy from the application menu, or run `smartproxy open`.

### Connect failed: no internet

Smart Proxy could not reach the internet through its own proxy. Check your connection. Nothing was changed.

### Connect failed: upstream

The upstream proxy is down, rejected the login, or cannot reach the internet. Nothing was changed. Check it in Settings with **Test connection**.

### Unsupported system or locked settings

On Linux only the GNOME desktop is supported; other desktops (KDE and others) show "unsupported" and nothing is changed. On Windows, a proxy managed by your organisation (group policy) cannot be changed, and Smart Proxy says so. If an administrator locked the proxy settings, Smart Proxy explains and changes nothing.

### Some programs are not using the proxy

They ignore the desktop proxy setting. See *Which programs use it*.

### A site fails with "DNS over HTTPS resolvers failed"

Your network blocks both resolvers. Check your connection, or enable the DNS fallback in Settings.

## Privacy

Smart Proxy reads your GNOME proxy settings and stores a backup of them in `~/.local/state/smart-proxy/state.json` (readable only by you) while connected. Settings live in `~/.config/smart-proxy/`. No account, cloud service or telemetry is involved.

## FAQ

### Does it need a cloud account?

No. Everything runs on your computer.

### Does it change my network settings?

Only the desktop proxy settings, only after you click Allow, and they are restored when you disconnect.

### Does it route every application?

No, only applications that follow the desktop proxy setting. Full-device routing is not implemented.

### Does it work on Windows or macOS?

Versions exist, but they have **not been tested on real Windows or Mac computers**, and the installers are unsigned. Treat them as a preview. Ubuntu with GNOME is the tested platform. If you try Windows or macOS, note your proxy settings first so you can undo them by hand: Windows Settings, Network & Internet, Proxy; macOS System Settings, Network, your connection, Details, Proxies.

### Can my phone use my computer's internet?

Yes, through **Computer provides proxy**, for apps and Wi-Fi networks that follow the phone's Wi-Fi proxy setting. It does not cover mobile data.

### Can my computer use my phone's internet?

Yes, if the phone runs a compatible proxy-server app. See **Phone provides proxy**.

### Does it work over USB?

Only as a way to see a USB network connection. Ordinary USB tethering does not make a phone a proxy server.

### Does it work on Ubuntu?

Yes, Ubuntu with the GNOME desktop is the tested platform.

### Do I need to install anything else?

No. The installer includes everything it needs. On Ubuntu a system keyring (installed by default on GNOME) is used to remember upstream proxy passwords; without one, passwords are asked for each session.
