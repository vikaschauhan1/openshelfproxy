# Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Dashboard says it cannot reach the agent | `systemctl --user status smartproxy`; start with `systemctl --user start smartproxy`; read `journalctl --user -u smartproxy -n 50`. |
| "Port 8765 is already in use" in the log | Another program uses the dashboard port. Stop it. Smart Proxy does not pick a different dashboard port. |
| Page asks to sign in | Open Smart Proxy from the application menu, or run `smartproxy open`. Sign-in links last 60 seconds and work once. |
| Connect fails: unsupported desktop | Version 1 supports GNOME only. Nothing was changed. |
| Connect fails: settings locked | An administrator locked `org.gnome.system.proxy`. Nothing was changed. |
| Connect fails: no internet | The proxy could not reach the internet. Check the connection. Nothing was changed. |
| Connect fails: upstream | The upstream proxy is down, rejected the login, or has no internet. Use Settings → Test connection. Smart Proxy never falls back to a direct connection. |
| "DNS over HTTPS resolvers failed" | The network blocks `1.1.1.1` and `8.8.8.8` over HTTPS. Check the connection, or enable the DNS fallback in Settings. |
| Recovery required | You or another program changed the proxy settings while connected. Use **Restore my original settings**, or `smartproxy restore --force`. |
| Internet broken after a crash | `smartproxy restore` (safe to repeat). It runs automatically at every login and whenever the service stops. |
| A program ignores the proxy | Terminal tools, `apt` and some applications do not follow the desktop proxy setting. |
| Sharing: "No usable network connection" | No private (home/office) network address was found. Connect to Wi-Fi or Ethernet. |
| Sharing: "public address" | The network has a public address. Smart Proxy refuses to share there so it cannot become an open proxy. |
| Phone cannot connect to the shared proxy | Check the computer firewall (for example `sudo ufw allow from 192.168.1.0/24 to any port <port>`), that both are on the same Wi-Fi, that Wi-Fi client isolation is off, and that the phone uses the server and port shown now (they change if the network changes). |
| Phone gets 407 | Wrong or missing password. Android's Wi-Fi screen has no password fields: approve the phone's address in the dashboard instead. |
| Device blocked | Too many wrong passwords (5-minute block) or you revoked it. Stop and start sharing to clear revocations. |
| "Network lost" while sharing | The shared network disappeared. Sharing resumes by itself when a private network returns. |
| Phone profile test says unreachable | Use the address the phone app shows for Wi-Fi, keep the app open, same network, client isolation off. |
| After a network change the connection shows an error | The connection could not be restored; your previous proxy settings were put back. Click Connect again. |
| A site says 403 "Refused by Smart Proxy" | The destination is a local or private address, which is always refused. |

## Windows and macOS (previews, not yet tested on real machines)

| Symptom | Fix |
|---|---|
| Windows: "Windows protected your PC" | The installer is unsigned. Click More info, then Run anyway, only for a file from the official Releases page. |
| Windows: proxy is managed by your organisation | A group-policy proxy cannot be changed; Smart Proxy says so and changes nothing. |
| Windows: dashboard cannot reach the agent | Sign out and in, or open Smart Proxy from the Start menu. Logs: `%LOCALAPPDATA%\SmartProxy`. |
| Windows: internet broken after a crash | `"%LOCALAPPDATA%\Programs\SmartProxy\bin\smartproxy.cmd" restore`. Or Settings, Network & Internet, Proxy, switch off "Use a proxy server". |
| macOS: "cannot be opened because the developer cannot be verified" | The app is unsigned. Right-click it, choose Open, confirm. Or System Settings, Privacy & Security, Open Anyway. |
| macOS: asks for an administrator password when connecting | `networksetup` may need it on some Macs or managed devices. Tell us in an issue with your macOS version. |
| macOS: dashboard cannot reach the agent | Open Smart Proxy from Applications again. Logs: `~/Library/Logs/SmartProxy`. |
| macOS: internet broken after a crash | `/Applications/Smart\ Proxy.app/Contents/Resources/bin/smartproxy restore`. Or System Settings, Network, your connection, Details, Proxies, switch everything off. |
| macOS: a switched-off `127.0.0.1` proxy entry remains after disconnect | Expected: macOS cannot clear a proxy address once set. It is switched off and does nothing. |

## Manual recovery without Smart Proxy (Ubuntu)

If `smartproxy` is unavailable, reset the GNOME setting directly:

```
gsettings set org.gnome.system.proxy mode 'none'
```

This does not bring back a previous PAC or manual proxy. The backup is in `~/.local/state/smart-proxy/state.json`.

## Diagnostics

The **Diagnostics** page shows real agent values and never contains passwords or tokens. Logs never contain full URLs or headers: `journalctl --user -u smartproxy`.
