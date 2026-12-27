# Getting started (no technical knowledge needed)

Smart Proxy helps your computer reach websites through a safer, private route, and lets your phone use your computer's internet the same way. You click buttons; you never type technical settings.

Smart Proxy is made for **Ubuntu, Windows and Mac**:

| System | Status |
|---|---|
| Ubuntu (normal GNOME desktop) | Tested on real hardware |
| Windows 10 / 11 | Preview. Not yet tested on a real Windows PC; the installer is unsigned, so Windows will warn you |
| Mac (Apple Silicon or Intel) | Preview. Not yet tested on a real Mac; the app is unsigned, so macOS will block it at first |

If you try Windows or Mac, write down your current proxy settings first (Windows: Settings, Network & Internet, Proxy. Mac: System Settings, Network, your connection, Details, Proxies) so you can put them back by hand if anything goes wrong.

## 1. Install (once, about 2 minutes)

Download the file for your system from the project's **Releases** page. Nothing else needs to be installed. For exact file names, a checksum check, where files go, and uninstalling, see the [installation guide](installation-guide.md).

### Ubuntu
1. Download the file ending in `.deb` (for example `smart-proxy_0.2.0_amd64.deb`).
2. Double-click it. In the **Software Install** window click **Install** and type your computer password.
   - Prefer a terminal? Press Ctrl+Alt+T and run: `sudo apt install ./smart-proxy_0.2.0_amd64.deb`
3. Log out and back in once (or restart). Installing changes none of your settings.

### Windows
1. Download `SmartProxy-Setup-0.2.0-x64.exe`.
2. Double-click it. Windows says **"Windows protected your PC"** because the installer is not signed. Click **More info**, then **Run anyway**. Only do this for a file you downloaded from the official Releases page.
3. Click through the installer. It installs just for you and does not ask for an administrator password. Installing changes none of your settings.
4. Smart Proxy then starts by itself every time you sign in to Windows.

### Mac
1. Download the `.dmg` that matches your Mac: `SmartProxy-0.2.0-arm64.dmg` for Apple Silicon (M1, M2, M3, M4) or `SmartProxy-0.2.0-x64.dmg` for Intel. (Apple menu, About This Mac, shows which you have.)
2. Open the `.dmg` and drag **Smart Proxy** into **Applications**.
3. Do not double-click it yet. In Applications, **right-click** (or Control-click) **Smart Proxy**, choose **Open**, then click **Open** again. macOS blocks unsigned apps on a normal double-click. If it still refuses, open System Settings, Privacy & Security, scroll down and click **Open Anyway**.
4. The first time it runs it sets itself up to start whenever you log in. No administrator password is needed. Installing changes none of your settings.

## 2. Open it

- **Ubuntu:** press the **Super key** (the logo key), type **Smart Proxy**, and click the icon.
- **Windows:** open the **Start menu**, type **Smart Proxy**, and click it.
- **Mac:** open **Applications** (or press Cmd+Space and type **Smart Proxy**) and open it.

Your web browser opens the Smart Proxy page. In the top right it should say **Agent: Ready**.

If it says "Sign-in needed", close the tab and open Smart Proxy from the menu again.

## 3. Use it on this computer (one click)

1. Make sure **One-click local proxy** is selected.
2. Click **Connect**.
3. A window lists exactly what will change. Click **Allow**. (**Cancel** changes nothing.)
4. Wait for the green **Connected**. Your browser now uses Smart Proxy.
5. When you are done, click **Disconnect**. Everything is put back exactly as it was.

Good to know: browsers that use the system proxy (Chrome, Edge, Safari, and Firefox set to "Use system proxy settings") follow this. Some programs (terminal commands, software updates) ignore it.

## 4. Let your phone use this computer's internet

1. Connect the phone and the computer to the **same Wi-Fi**.
2. In Smart Proxy choose **Computer provides proxy**, then click **Start sharing**.
3. Scan the **QR code** with the phone camera. A page opens showing what to enter.
4. **Android:** Settings, Wi-Fi, tap your network, Edit (or Advanced), Proxy: **Manual**. Type the **Server** and **Port** shown. Save.
   - Android's screen has no password box. On the Smart Proxy page, click **Approve this device** and type the phone address shown on the phone's setup page.
5. **iPhone:** Settings, Wi-Fi, tap the (i) next to your network, HTTP Proxy, **Manual**. Enter the Server and Port, turn on **Authentication**, and enter the Username and Password from Smart Proxy (use **Show** to see the password).
6. Open a website on the phone to test. The phone appears under **Connected devices**.
7. Click **Stop sharing** when finished.

If the phone cannot connect: check that both are on the same Wi-Fi, that the router does not have "client isolation" turned on, and that the computer's firewall is not blocking it (see Troubleshooting).

## 5. Use another proxy (optional)

- **Use existing proxy:** if a provider or friend gave you proxy details (address, port, maybe a username and password), choose this card, click **Add a profile**, enter them, click **Test**, then **Use**, then **Connect**. Use only providers you trust: they can see which sites you visit.
- **Phone provides proxy:** the same, but the proxy runs in an app on your phone.

## 6. If something goes wrong

Smart Proxy puts your settings back when you click Disconnect, when it stops, and when you next sign in after a crash or power cut. If your internet still seems broken, run the restore command (it is always safe):

- **Ubuntu:** open a terminal and run `smartproxy restore`
- **Windows:** open Command Prompt and run `"%LOCALAPPDATA%\Programs\SmartProxy\bin\smartproxy.cmd" restore`
- **Mac:** open Terminal and run `/Applications/Smart\ Proxy.app/Contents/Resources/bin/smartproxy restore`

Still stuck? Turn the proxy off by hand: Windows Settings, Network & Internet, Proxy, switch off "Use a proxy server". Mac System Settings, Network, your connection, Details, Proxies, switch everything off. Ubuntu Settings, Network, Network Proxy, set to Disabled.

Page will not open: Ubuntu `systemctl --user start smartproxy`; Windows sign out and in again; Mac open Smart Proxy from Applications again. Then open it from the menu once more. More help: the **Help & User Guide** tab inside the app and `docs/troubleshooting.md`.

## 7. Remove it

- **Ubuntu:** open a terminal and run `sudo apt remove smart-proxy`.
- **Windows:** Settings, Apps, Installed apps, **Smart Proxy**, Uninstall.
- **Mac:** double-click **Uninstall Smart Proxy.sh** from the `.dmg` (it removes the background helpers and restores your settings), then drag the app to the Trash.

Your settings are put back. Saved profiles stay on your computer until you delete the Smart Proxy settings folder.

## Please note

Smart Proxy is not an anonymity tool and cannot guarantee privacy or access to every site. Follow the laws and network rules that apply to you.
