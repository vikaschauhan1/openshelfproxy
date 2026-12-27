# Getting started (no technical knowledge needed)

Smart Proxy helps your computer reach websites through a safer, private route, and lets your phone use your computer's internet the same way. You click buttons; you never type technical settings.

**Tested and supported:** Ubuntu Linux with the GNOME desktop (the normal Ubuntu look).

**Windows and Mac:** versions exist but have **not been tested on real Windows or Mac computers** and are not signed, so your computer will show security warnings. Treat them as a preview for people who are comfortable undoing proxy settings by hand. The steps below are for Ubuntu; the in-app **Help & User Guide** has the Windows and Mac steps.

## 1. Install (once, about 2 minutes)

1. Go to the project's **Releases** page on GitHub and download the file ending in `.deb` (for example `smart-proxy_0.2.0_amd64.deb`).
2. Double-click the file. The **Software Install** window opens. Click **Install** and type your computer password.
   - Prefer a terminal? Open it (Ctrl+Alt+T), go to the folder with the file, and run: `sudo apt install ./smart-proxy_0.2.0_amd64.deb`
3. Nothing else to install. Installing does **not** change any of your settings.
4. Log out and back in once (or restart).

## 2. Open it

Press the **Super key** (the Windows-logo key), type **Smart Proxy**, and click the icon. Your web browser opens the Smart Proxy page. In the top right it should say **Agent: Ready**.

If it says "Sign-in needed", close the tab and open Smart Proxy from the menu again.

## 3. Use it on this computer (one click)

1. Make sure **One-click local proxy** is selected.
2. Click **Connect**.
3. A window lists exactly what will change. Click **Allow**. (**Cancel** changes nothing.)
4. Wait for the green **Connected**. Your browser now uses Smart Proxy.
5. When you are done, click **Disconnect**. Everything is put back exactly as it was.

Good to know: browsers such as Chrome and Firefox follow this setting. Some programs (terminal commands, software updates) ignore it.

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

- **No internet after a crash:** open a terminal and run `smartproxy restore`. This is always safe to run.
- **Page will not open:** run `systemctl --user start smartproxy` and open Smart Proxy again.
- More help: the **Help & User Guide** tab inside the app, and `docs/troubleshooting.md`.

## 7. Remove it

Open a terminal and run `sudo apt remove smart-proxy`. Your settings are put back. Your saved profiles stay in `~/.config/smart-proxy` until you delete that folder.

## Please note

Smart Proxy is not an anonymity tool and cannot guarantee privacy or access to every site. Follow the laws and network rules that apply to you.
