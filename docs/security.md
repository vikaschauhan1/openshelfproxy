# Security

## Model

Smart Proxy runs as the logged-in user. It never runs as root and never needs `sudo`. It exposes two loopback-only listeners:

- **Dashboard and API**: `127.0.0.1:8765`
- **Proxy**: `127.0.0.1:8080`, or another free port

Neither is reachable from another device.

## Dashboard and API

- **Pairing:** `smartproxy open` reads an admin token from a 0600 file in `$XDG_RUNTIME_DIR`, asks the agent for a one-time code (valid 60 seconds), and opens the dashboard with the code in the URL *fragment* (never sent to servers or logs). The dashboard exchanges it for an `HttpOnly`, `SameSite=Strict` cookie and clears the fragment.
- **Host check:** only `127.0.0.1:<port>` and `localhost:<port>` are accepted, which blocks DNS rebinding.
- **Origin check:** requests with any other `Origin` are refused, state-changing requests must carry the expected `Origin`, and WebSocket handshakes require a valid session, `Origin` and `Host`.
- Input is validated with strict schemas. There is no endpoint that runs commands.
- Sign-in and state-changing endpoints are rate-limited.
- Secrets never appear in status, settings, diagnostics or logs.
- `Content-Security-Policy`, `X-Frame-Options: DENY`, `nosniff` and `no-store` are set.

## Proxy

- Loopback only. Connection limit, idle and connect timeouts, header timeout.
- **Destination guard:** names are resolved with DNS over HTTPS; every resolved address must be public. Loopback, private, link-local, CGNAT, multicast and metadata (`169.254.169.254`, `fd00:ec2::254`) addresses, IPv4-mapped IPv6 forms, and local names (`localhost`, single-label, `.local`, `.internal`, …) are refused. The connection goes to the address that was checked, so a name that changes its answer cannot bypass the check (DNS rebinding).
- With an upstream, the hostname is sent to the upstream. Local names and private IP literals are still refused. If the upstream fails the request fails; there is no direct fallback.
- HTTPS is tunnelled, not decrypted. No root certificate is ever installed.
- Logs record event categories only, not URLs, headers or credentials.

## System proxy changes

- System tools are run with fixed argument lists, never through a shell: `gsettings` (Ubuntu), `reg.exe` and a WinINet refresh (Windows), `networksetup` (macOS). Nothing a browser sends is ever placed in a command.
- Every key in `org.gnome.system.proxy*` is backed up before anything changes. The backup is written (0600, atomically) *before* the first change, and is never overwritten while a session is active.
- Restore only touches keys Smart Proxy changed. If a key changed since, nothing is overwritten (`RECOVERY_REQUIRED`) unless you choose to force it.

## Secrets

An upstream password is stored with Secret Service (`secret-tool`, password passed on stdin, never on the command line). With no keyring, it lives only in memory until the agent restarts. Passwords are never written to the settings file.

## Sharing with other devices (computer provides proxy)

- The shared listener binds only to one **RFC 1918 private address** of a real (non-virtual) interface. Never `0.0.0.0`, never a public address.
- Connections from outside the interface's subnet are dropped before anything is read. This prevents use as an open proxy from the wider internet.
- Every request needs credentials: a generated username (`sp-xxxxxx`) and 144-bit random password (HTTP Basic `Proxy-Authorization`, or SOCKS5 username/password, RFC 1929), compared in constant time. Exception: **one** approved private address on the same subnet, no password, expiring when sharing stops.
- After 10 wrong passwords in 60 seconds an address is blocked for 5 minutes. A revoked device is blocked for the rest of the session.
- Destination rules still apply: private, loopback, link-local and metadata addresses are refused, so a shared client cannot reach other devices on the LAN through the computer.
- The setup page (opened by QR) is served only to allowed clients, shows the endpoint and the requesting device's address, and never contains the password. The QR contains only the setup page address, not credentials.
- Credentials are returned only by a dedicated authenticated endpoint, are not in status or diagnostics, and are discarded when sharing stops.
- Traffic between the phone and the computer is plain HTTP/SOCKS on the LAN (as with any Wi-Fi proxy). Use trusted networks.
- Profiles are stored in a 0600 SQLite file; passwords only in the keyring (or memory).

## Windows and macOS notes

- Both run as the signed-in user, never as administrator or root. The Windows installer is per-user; macOS uses per-user LaunchAgents.
- Files holding settings and backups are protected by your user profile permissions. On Windows `chmod` does nothing, so protection relies on the folders under `%APPDATA%` and `%LOCALAPPDATA%`.
- The installers are **unsigned**, so you cannot rely on the operating system to prove who made them. Check the `.sha256` file against the Releases page and download only from the official project.

## Known limitations

- Sharing exposes an authenticated proxy to your LAN while on; an approved-address device is not authenticated.
- Other programs on the same computer can use the local proxy (it has no password).
- The destination guard cannot protect applications that ignore the proxy.
- The dashboard uses plain HTTP on loopback; any process running as the same user could read the admin token file.
- Smart Proxy is not an anonymity tool. The upstream operator can see your traffic destinations.

Report vulnerabilities privately to the project maintainer.
